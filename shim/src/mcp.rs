use crate::ipc::{IpcConnection, IpcError};
use crate::lifecycle::{ensure_server_running_default, parent_pid};
use crate::paths::{resolve_data_directory, resolve_ipc_endpoint};
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};
use std::path::Path;
use std::time::Duration;

const RECONNECT_ATTEMPTS: usize = 4;

struct SessionState {
    session_id: Option<String>,
    initialize_params: Option<Value>,
    last_handle: Option<String>,
    joined_agent_ids: Vec<String>,
    told_to_record: Vec<String>,
    client_pid: Option<u32>,
    cwd: Option<String>,
}

impl SessionState {
    fn new() -> Self {
        let cwd = std::env::current_dir()
            .ok()
            .map(|path| path.to_string_lossy().into_owned());
        Self {
            session_id: None,
            initialize_params: None,
            last_handle: None,
            joined_agent_ids: Vec::new(),
            told_to_record: Vec::new(),
            client_pid: parent_pid(),
            cwd,
        }
    }

    fn open_payload(&self) -> Value {
        let mut obj = serde_json::Map::new();
        if let Some(pid) = self.client_pid {
            obj.insert("clientPid".to_string(), json!(pid));
        }
        if let Some(ref cwd) = self.cwd {
            obj.insert("cwd".to_string(), json!(cwd));
        }
        if let Some(ref params) = self.initialize_params {
            obj.insert("initializeParams".to_string(), params.clone());
        }
        if let Some(ref sid) = self.session_id {
            obj.insert("resumeSessionId".to_string(), json!(sid));
        }
        if let Some(ref handle) = self.last_handle {
            obj.insert("lastHandle".to_string(), json!(handle));
        }
        if !self.joined_agent_ids.is_empty() {
            obj.insert("joinedAgentIds".to_string(), json!(self.joined_agent_ids));
        }
        if !self.told_to_record.is_empty() {
            obj.insert("toldToRecord".to_string(), json!(self.told_to_record));
        }
        Value::Object(obj)
    }

    fn update_from_state(&mut self, state: &Value) {
        if let Some(handle) = state.get("lastHandle") {
            self.last_handle = handle.as_str().map(ToString::to_string);
        }
        if let Some(arr) = state.get("joinedAgentIds").and_then(Value::as_array) {
            self.joined_agent_ids = arr
                .iter()
                .filter_map(Value::as_str)
                .map(ToString::to_string)
                .collect();
        }
        if let Some(arr) = state.get("toldToRecord").and_then(Value::as_array) {
            self.told_to_record = arr
                .iter()
                .filter_map(Value::as_str)
                .map(ToString::to_string)
                .collect();
        }
    }
}

fn connect_and_open(
    data_dir: &Path,
    endpoint: &str,
    state: &mut SessionState,
) -> Result<IpcConnection, String> {
    ensure_server_running_default(data_dir)?;
    let mut conn = IpcConnection::connect(endpoint, Duration::from_secs(3))
        .map_err(|err| format!("failed to connect to concos server: {err}"))?;
    let opened = conn
        .call("mcp.open", Some(state.open_payload()))
        .map_err(|err| format!("mcp.open failed: {err}"))?;
    if let Some(sid) = opened.get("sessionId").and_then(Value::as_str) {
        state.session_id = Some(sid.to_string());
    }
    Ok(conn)
}

/// Runs `concos-shim mcp [--room <ignored>]`: forwards stdio JSON-RPC lines over IPC with
/// seamless auto-reconnect and session recovery across server restarts.
pub fn run(_args: &[String]) -> i32 {
    let data_dir = match resolve_data_directory() {
        Ok(dir) => dir,
        Err(err) => {
            let _ = writeln!(io::stderr(), "concos-shim: {err}");
            return 1;
        }
    };
    let endpoint = match resolve_ipc_endpoint(&data_dir) {
        Ok(ep) => ep,
        Err(err) => {
            let _ = writeln!(io::stderr(), "concos-shim: {err}");
            return 1;
        }
    };

    let mut state = SessionState::new();
    let mut conn: Option<IpcConnection> = match connect_and_open(&data_dir, &endpoint, &mut state) {
        Ok(c) => Some(c),
        Err(err) => {
            let _ = writeln!(io::stderr(), "concos-shim: {err}");
            return 1;
        }
    };

    let stdin = io::stdin();
    let mut stdin_lock = stdin.lock();
    let stdout = io::stdout();
    let mut stdout_lock = stdout.lock();
    let mut line = String::new();

    loop {
        line.clear();
        match stdin_lock.read_line(&mut line) {
            Ok(0) => break, // stdin EOF
            Ok(_) => {}
            Err(_) => break,
        }

        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.trim().is_empty() {
            continue;
        }

        // Remember initialize params so reconnect after server restart preserves them
        if let Ok(parsed) = serde_json::from_str::<Value>(trimmed) {
            if parsed.get("method").and_then(Value::as_str) == Some("initialize") {
                if let Some(params) = parsed.get("params").filter(|v| v.is_object()) {
                    state.initialize_params = Some(params.clone());
                }
            }
        }

        let mut handled = false;
        for _attempt in 0..RECONNECT_ATTEMPTS {
            if conn.is_none() {
                match connect_and_open(&data_dir, &endpoint, &mut state) {
                    Ok(next) => conn = Some(next),
                    Err(_) => {
                        std::thread::sleep(Duration::from_millis(50));
                        continue;
                    }
                }
            }

            let sid = state.session_id.clone().unwrap_or_default();
            let req = json!({ "sessionId": sid, "line": trimmed });
            match conn.as_mut().unwrap().call("mcp.request", Some(req)) {
                Ok(result) => {
                    if let Some(next_state) = result.get("state") {
                        state.update_from_state(next_state);
                    }
                    if let Some(responses) = result.get("responses").and_then(Value::as_array) {
                        for resp in responses {
                            if let Some(text) = resp.as_str() {
                                if writeln!(stdout_lock, "{text}").is_err() {
                                    break;
                                }
                            }
                        }
                        let _ = stdout_lock.flush();
                    }
                    handled = true;
                    break;
                }
                Err(IpcError::Io(_)) => {
                    // Server restarted or pipe dropped: reconnect and replay this request
                    conn = None;
                    continue;
                }
                Err(err) => {
                    let _ = writeln!(io::stderr(), "concos-shim: {err}");
                    handled = true;
                    break;
                }
            }
        }

        if !handled {
            let _ = writeln!(
                io::stderr(),
                "concos-shim: failed to reconnect to concos server after {RECONNECT_ATTEMPTS} attempts"
            );
        }
    }

    // Best-effort mcp.close on stdin EOF, then exit 0 immediately
    if let (Some(mut active), Some(sid)) = (conn, state.session_id) {
        let _ = active.call("mcp.close", Some(json!({ "sessionId": sid })));
    }
    0
}
