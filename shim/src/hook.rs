use crate::ipc::{IpcConnection, IpcError};
use crate::lifecycle::{ensure_server_running, parent_pid};
use crate::paths::{resolve_data_directory, resolve_ipc_endpoint};
use serde_json::{json, Value};
use std::io::{self, Read, Write};
use std::path::Path;
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

const MAX_HOOK_INPUT_BYTES: usize = 1024 * 1024;
const STDIN_TIMEOUT: Duration = Duration::from_secs(2);
const HOOK_CONNECT_TIMEOUT: Duration = Duration::from_secs(2);
/// Leaves the closing server time to start its successor before every watch tries to.
const RESUME_DELAY: Duration = Duration::from_millis(300);
const RESUME_ATTEMPTS: u32 = 5;
/// A wait that held this long was not part of the same outage as the one before it.
const STEADY_WAIT: Duration = Duration::from_secs(10);
const VALID_HOOK_KINDS: [&str; 6] = [
    "session-start",
    "prompt",
    "file-edited",
    "turn-end",
    "session-end",
    "watch",
];

fn read_stdin_bounded(timeout: Duration) -> Result<String, String> {
    let (tx, rx) = mpsc::channel::<Result<String, String>>();
    thread::spawn(move || {
        let mut stdin = io::stdin();
        let mut buf = Vec::new();
        let mut chunk = [0u8; 8192];
        loop {
            match stdin.read(&mut chunk) {
                Ok(0) => break,
                Ok(n) => {
                    if buf.len() + n > MAX_HOOK_INPUT_BYTES {
                        let _ = tx.send(Err("hook input exceeds 1 MiB".to_string()));
                        return;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                }
                Err(err) => {
                    let _ = tx.send(Err(format!("stdin read failed: {err}")));
                    return;
                }
            }
        }
        match String::from_utf8(buf) {
            Ok(text) => {
                let _ = tx.send(Ok(text));
            }
            Err(err) => {
                let _ = tx.send(Err(format!("invalid UTF-8: {err}")));
            }
        }
    });

    match rx.recv_timeout(timeout) {
        Ok(res) => res,
        Err(_) => Err("hook input timed out".to_string()),
    }
}

fn parse_hook_args(args: &[String]) -> Option<(String, String)> {
    let mut kind: Option<String> = None;
    let mut host: Option<String> = None;
    let mut idx = 0;
    while idx < args.len() {
        let arg = &args[idx];
        if arg == "--host" {
            idx += 1;
            host = args.get(idx).cloned();
        } else if let Some(val) = arg.strip_prefix("--host=") {
            host = Some(val.to_string());
        } else if arg == "--room" || arg == "--room-base64" {
            idx += 1; // legacy selector: ignored
        } else if arg.starts_with("--room=") || arg.starts_with("--room-base64=") {
            // ignored
        } else if arg.starts_with('-') {
            return None;
        } else if kind.is_none() {
            kind = Some(arg.clone());
        } else {
            return None;
        }
        idx += 1;
    }
    let k = kind?;
    if !VALID_HOOK_KINDS.contains(&k.as_str()) {
        return None;
    }
    let h = host.unwrap_or_else(|| "claude".to_string());
    Some((k, h))
}

fn emit_neutral() -> i32 {
    let _ = writeln!(io::stdout(), "{{}}");
    let _ = io::stdout().flush();
    0
}

#[derive(Debug, PartialEq)]
enum WaitEnd {
    Wake(String),
    Stop,
    /// The server went away before it answered.
    Lost,
}

fn read_wait_response(response: Result<Value, IpcError>) -> WaitEnd {
    match response {
        Ok(resp) => {
            if resp.get("action").and_then(Value::as_str) == Some("wake") {
                if let Some(text) = resp.get("text").and_then(Value::as_str) {
                    return WaitEnd::Wake(text.to_string());
                }
            }
            WaitEnd::Stop
        }
        Err(IpcError::Io(_)) => WaitEnd::Lost,
        Err(_) => WaitEnd::Stop,
    }
}

fn wait_for_wake(data_dir: &Path, endpoint: &str, payload: Value) -> WaitEnd {
    if ensure_server_running(data_dir, Duration::from_secs(5)).is_err() {
        return WaitEnd::Lost;
    }
    let Ok(mut conn) = IpcConnection::connect(endpoint, Duration::from_secs(3)) else {
        return WaitEnd::Lost;
    };
    read_wait_response(conn.call("wake.wait", Some(payload)))
}

fn run_watch(host: &str, raw: Value) -> i32 {
    // Codex uses direct server-side wake; watch hook exits immediately with {}
    if host != "claude" {
        return emit_neutral();
    }

    let has_session = raw
        .get("session_id")
        .and_then(Value::as_str)
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    if !has_session {
        return emit_neutral();
    }

    let Ok(data_dir) = resolve_data_directory() else {
        return emit_neutral();
    };
    let Ok(endpoint) = resolve_ipc_endpoint(&data_dir) else {
        return emit_neutral();
    };

    let mut payload = serde_json::Map::new();
    payload.insert("host".to_string(), json!(host));
    payload.insert("raw".to_string(), raw);
    if let Some(pid) = parent_pid() {
        payload.insert("clientPid".to_string(), json!(pid));
    }

    // A restarting server drops the wait instead of answering it: wait again on the next one.
    // `waitedMs` tells the server how much of the watch is spent, and that this caller comes back.
    let started = Instant::now();
    let mut losses: u32 = 0;
    loop {
        let sent = Instant::now();
        let waited_ms = sent.duration_since(started).as_millis() as u64;
        payload.insert("waitedMs".to_string(), json!(waited_ms));
        match wait_for_wake(&data_dir, &endpoint, Value::Object(payload.clone())) {
            WaitEnd::Wake(text) => {
                let _ = writeln!(io::stderr(), "{text}");
                let _ = io::stderr().flush();
                return 2;
            }
            WaitEnd::Stop => return emit_neutral(),
            WaitEnd::Lost => {
                if sent.elapsed() >= STEADY_WAIT {
                    losses = 0;
                }
                losses += 1;
                if losses > RESUME_ATTEMPTS {
                    return emit_neutral();
                }
                thread::sleep(RESUME_DELAY * losses);
            }
        }
    }
}

/// Runs `concos-shim hook <kind> --host <host>`.
/// Always exits 0 with `{}` on any input/IPC failure (except Claude `wake.wait` wake -> stderr + exit 2).
pub fn run(args: &[String]) -> i32 {
    let Some((kind, host)) = parse_hook_args(args) else {
        return emit_neutral();
    };

    let Ok(raw_text) = read_stdin_bounded(STDIN_TIMEOUT) else {
        return emit_neutral();
    };
    let Ok(raw_json) = serde_json::from_str::<Value>(&raw_text) else {
        return emit_neutral();
    };
    if !raw_json.is_object() {
        return emit_neutral();
    }

    if kind == "watch" {
        return run_watch(&host, raw_json);
    }

    let Ok(data_dir) = resolve_data_directory() else {
        return emit_neutral();
    };
    let Ok(endpoint) = resolve_ipc_endpoint(&data_dir) else {
        return emit_neutral();
    };
    if ensure_server_running(&data_dir, HOOK_CONNECT_TIMEOUT).is_err() {
        return emit_neutral();
    }
    let Ok(mut conn) = IpcConnection::connect(&endpoint, HOOK_CONNECT_TIMEOUT) else {
        return emit_neutral();
    };

    let mut payload = serde_json::Map::new();
    payload.insert("host".to_string(), json!(host));
    payload.insert("kind".to_string(), json!(kind));
    payload.insert("raw".to_string(), raw_json);
    if let Some(pid) = parent_pid() {
        payload.insert("clientPid".to_string(), json!(pid));
    }

    match conn.call("hook.event", Some(Value::Object(payload))) {
        Ok(resp) => {
            let output = resp.get("output").cloned().unwrap_or_else(|| json!({}));
            if let Ok(line) = serde_json::to_string(&output) {
                let _ = writeln!(io::stdout(), "{line}");
                let _ = io::stdout().flush();
                return 0;
            }
            emit_neutral()
        }
        Err(_) => emit_neutral(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_hook_args_accepts_valid_flags_and_legacy_room() {
        let args: Vec<String> = vec![
            "turn-end".into(),
            "--host".into(),
            "claude".into(),
            "--room".into(),
            "dev".into(),
        ];
        assert_eq!(
            parse_hook_args(&args),
            Some(("turn-end".to_string(), "claude".to_string()))
        );
    }

    #[test]
    fn only_a_dropped_wait_is_sent_again() {
        let dropped = IpcError::Io(io::Error::new(io::ErrorKind::UnexpectedEof, "closed"));
        assert_eq!(read_wait_response(Err(dropped)), WaitEnd::Lost);
        let refused = IpcError::Remote {
            code: "ROOM_ERROR".to_string(),
            message: "no".to_string(),
        };
        assert_eq!(read_wait_response(Err(refused)), WaitEnd::Stop);
        assert_eq!(read_wait_response(Ok(json!({ "action": "stop" }))), WaitEnd::Stop);
        assert_eq!(
            read_wait_response(Ok(json!({ "action": "wake", "text": "hi" }))),
            WaitEnd::Wake("hi".to_string())
        );
    }

    #[test]
    fn parse_hook_args_rejects_unknown_kind() {
        let args: Vec<String> = vec!["bad-event".into(), "--host".into(), "codex".into()];
        assert_eq!(parse_hook_args(&args), None);
    }
}
