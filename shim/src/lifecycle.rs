use crate::ipc::IpcConnection;
use crate::paths::resolve_ipc_endpoint;
use serde::Deserialize;
use serde_json::{json, Value};
use std::env;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
#[cfg(unix)]
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant, SystemTime};

const START_TIMEOUT: Duration = Duration::from_secs(5);
const STALE_LOCK_SECS: u64 = 15;
const BACKOFF_MS: [u64; 4] = [30, 50, 100, 200];

#[derive(Deserialize)]
struct RuntimeRecord {
    #[serde(rename = "nodePath")]
    node_path: Option<String>,
    #[serde(rename = "cliPath")]
    cli_path: Option<String>,
}

struct LockGuard {
    path: PathBuf,
}

impl Drop for LockGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

#[cfg(windows)]
pub fn is_process_running(pid: u32) -> bool {
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const STILL_ACTIVE: u32 = 259;

    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> isize;
        fn GetExitCodeProcess(handle: isize, exit_code: *mut u32) -> i32;
        fn CloseHandle(handle: isize) -> i32;
    }

    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle == 0 {
            return false;
        }
        let mut code: u32 = 0;
        let ok = GetExitCodeProcess(handle, &mut code);
        CloseHandle(handle);
        ok != 0 && code == STILL_ACTIVE
    }
}

#[cfg(unix)]
pub fn is_process_running(pid: u32) -> bool {
    unsafe {
        let ret = libc::kill(pid as libc::pid_t, 0);
        if ret == 0 {
            return true;
        }
        let err = std::io::Error::last_os_error();
        err.raw_os_error() == Some(libc::EPERM)
    }
}

pub fn ping_server(data_dir: &Path) -> Option<Value> {
    let endpoint = resolve_ipc_endpoint(data_dir).ok()?;
    let mut conn = IpcConnection::connect(&endpoint, Duration::from_millis(400)).ok()?;
    conn.call("server.ping", None).ok()
}

fn is_lock_stale(lock_path: &Path) -> bool {
    let Ok(meta) = fs::metadata(lock_path) else {
        return true;
    };
    if let Ok(modified) = meta.modified() {
        if let Ok(elapsed) = SystemTime::now().duration_since(modified) {
            if elapsed.as_secs() > STALE_LOCK_SECS {
                return true;
            }
        }
    }
    let Ok(content) = fs::read_to_string(lock_path) else {
        return true;
    };
    let Ok(parsed) = serde_json::from_str::<Value>(&content) else {
        return true;
    };
    if let Some(pid) = parsed.get("pid").and_then(Value::as_u64) {
        if pid <= u32::MAX as u64 && !is_process_running(pid as u32) {
            return true;
        }
    }
    false
}

/// Resolves `(node_executable, cli_js_path)` in design-doc §8.2 priority order:
/// 1. `CONCOS_NODE` / `CONCOS_CLI_JS`
/// 2. `<dataDir>/runtime.json`
/// 3. Relative to current executable (`../dist/cli.js`, `../../dist/cli.js`, `../../../dist/cli.js`) + `"node"`
pub fn resolve_server_runtime(data_dir: &Path) -> Result<(String, PathBuf), String> {
    let env_node = env::var("CONCOS_NODE").ok().filter(|v| !v.is_empty());
    let env_cli = env::var("CONCOS_CLI_JS").ok().filter(|v| !v.is_empty());
    if let Some(cli) = env_cli {
        let cli_path = PathBuf::from(cli);
        if cli_path.exists() {
            return Ok((env_node.unwrap_or_else(|| "node".to_string()), cli_path));
        }
    }

    let runtime_file = data_dir.join("runtime.json");
    if let Ok(text) = fs::read_to_string(&runtime_file) {
        if let Ok(record) = serde_json::from_str::<RuntimeRecord>(&text) {
            if let Some(cli) = record.cli_path.filter(|v| !v.is_empty()) {
                let cli_path = PathBuf::from(cli);
                if cli_path.exists() {
                    let node = env_node
                        .or(record.node_path.filter(|v| !v.is_empty()))
                        .unwrap_or_else(|| "node".to_string());
                    return Ok((node, cli_path));
                }
            }
        }
    }

    if let Ok(exe) = env::current_exe() {
        let mut cursor = exe.parent();
        for _ in 0..4 {
            let Some(dir) = cursor else { break };
            let candidate = dir.join("dist").join("cli.js");
            if candidate.exists() {
                return Ok((env_node.unwrap_or_else(|| "node".to_string()), candidate));
            }
            cursor = dir.parent();
        }
    }

    Err("could not locate concos dist/cli.js (set CONCOS_CLI_JS or run concos setup)".to_string())
}

#[cfg(windows)]
fn quote_windows_arg(arg: &str) -> String {
    if !arg.is_empty() && !arg.chars().any(|c| c == ' ' || c == '\t' || c == '"') {
        return arg.to_string();
    }
    let mut out = String::from("\"");
    let mut backslashes = 0usize;
    for ch in arg.chars() {
        if ch == '\\' {
            backslashes += 1;
        } else if ch == '"' {
            for _ in 0..(backslashes * 2 + 1) {
                out.push('\\');
            }
            out.push('"');
            backslashes = 0;
        } else {
            for _ in 0..backslashes {
                out.push('\\');
            }
            backslashes = 0;
            out.push(ch);
        }
    }
    for _ in 0..(backslashes * 2) {
        out.push('\\');
    }
    out.push('"');
    out
}

#[cfg(windows)]
fn spawn_detached_server(data_dir: &Path) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;

    const DETACHED_PROCESS: u32 = 0x0000_0008;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const CREATE_UNICODE_ENVIRONMENT: u32 = 0x0000_0400;

    #[repr(C)]
    struct StartupInfoW {
        cb: u32,
        lp_reserved: *mut u16,
        lp_desktop: *mut u16,
        lp_title: *mut u16,
        dw_x: u32,
        dw_y: u32,
        dw_x_size: u32,
        dw_y_size: u32,
        dw_x_count_chars: u32,
        dw_y_count_chars: u32,
        dw_fill_attribute: u32,
        dw_flags: u32,
        w_show_window: u16,
        cb_reserved2: u16,
        lp_reserved2: *mut u8,
        h_std_input: isize,
        h_std_output: isize,
        h_std_error: isize,
    }

    #[repr(C)]
    struct ProcessInformation {
        h_process: isize,
        h_thread: isize,
        dw_process_id: u32,
        dw_thread_id: u32,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateProcessW(
            lp_application_name: *const u16,
            lp_command_line: *mut u16,
            lp_process_attributes: *const u8,
            lp_thread_attributes: *const u8,
            b_inherit_handles: i32,
            dw_creation_flags: u32,
            lp_environment: *const u16,
            lp_current_directory: *const u16,
            lp_startup_info: *const StartupInfoW,
            lp_process_information: *mut ProcessInformation,
        ) -> i32;
        fn CloseHandle(handle: isize) -> i32;
    }

    let (node_bin, cli_path) = resolve_server_runtime(data_dir)?;
    let cmd_line = format!(
        "{} --max-semi-space-size=1 {} server run",
        quote_windows_arg(&node_bin),
        quote_windows_arg(&cli_path.to_string_lossy()),
    );
    let mut cmd_wide: Vec<u16> = OsStr::new(&cmd_line)
        .encode_wide()
        .chain(Some(0))
        .collect();

    // Build Unicode environment block with CONCOS_HOME set to data_dir
    let mut env_pairs: Vec<(String, String)> = env::vars()
        .filter(|(k, _)| !k.eq_ignore_ascii_case("CONCOS_HOME"))
        .collect();
    env_pairs.push((
        "CONCOS_HOME".to_string(),
        data_dir.to_string_lossy().into_owned(),
    ));
    env_pairs.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));

    let mut env_block: Vec<u16> = Vec::new();
    for (k, v) in env_pairs {
        env_block.extend(OsStr::new(&format!("{k}={v}")).encode_wide());
        env_block.push(0);
    }
    env_block.push(0);

    let mut si: StartupInfoW = unsafe { std::mem::zeroed() };
    si.cb = std::mem::size_of::<StartupInfoW>() as u32;
    let mut pi: ProcessInformation = unsafe { std::mem::zeroed() };

    // b_inherit_handles = 0 guarantees the detached server never holds the shim's stdout/stderr pipes open
    let ok = unsafe {
        CreateProcessW(
            ptr::null(),
            cmd_wide.as_mut_ptr(),
            ptr::null(),
            ptr::null(),
            0,
            DETACHED_PROCESS | CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT,
            env_block.as_ptr(),
            ptr::null(),
            &si,
            &mut pi,
        )
    };
    if ok == 0 {
        return Err(format!(
            "CreateProcessW failed for concos server ({node_bin}): {}",
            std::io::Error::last_os_error()
        ));
    }
    unsafe {
        CloseHandle(pi.h_thread);
        CloseHandle(pi.h_process);
    }
    Ok(())
}

#[cfg(unix)]
fn spawn_detached_server(data_dir: &Path) -> Result<(), String> {
    use std::os::unix::process::CommandExt;

    let (node_bin, cli_path) = resolve_server_runtime(data_dir)?;
    let mut cmd = Command::new(&node_bin);
    cmd.arg("--max-semi-space-size=1")
        .arg(&cli_path)
        .arg("server")
        .arg("run")
        .env("CONCOS_HOME", data_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    unsafe {
        cmd.pre_exec(|| {
            libc::setsid();
            Ok(())
        });
    }

    cmd.spawn()
        .map(|_| ())
        .map_err(|err| format!("failed to spawn concos server ({node_bin}): {err}"))
}

/// Ensures `concos-server` is running for `data_dir`, spawning it once under `<dataDir>/server.lock`.
pub fn ensure_server_running(data_dir: &Path, timeout: Duration) -> Result<Value, String> {
    if let Some(info) = ping_server(data_dir) {
        return Ok(info);
    }

    fs::create_dir_all(data_dir)
        .map_err(|err| format!("failed to create data directory: {err}"))?;
    let lock_path = data_dir.join("server.lock");
    let deadline = Instant::now() + timeout;
    let mut lock_guard: Option<LockGuard> = None;
    let mut attempt: usize = 0;

    while Instant::now() < deadline {
        if let Some(info) = ping_server(data_dir) {
            return Ok(info);
        }

        if lock_guard.is_none() {
            match OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&lock_path)
            {
                Ok(mut file) => {
                    let body = json!({
                        "pid": std::process::id(),
                        "startedAt": format!("{}", SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_secs()),
                    });
                    let _ = file.write_all(body.to_string().as_bytes());
                    lock_guard = Some(LockGuard {
                        path: lock_path.clone(),
                    });

                    if let Some(info) = ping_server(data_dir) {
                        return Ok(info);
                    }
                    spawn_detached_server(data_dir)?;
                }
                Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => {
                    if is_lock_stale(&lock_path) {
                        let _ = fs::remove_file(&lock_path);
                        continue;
                    }
                }
                Err(err) => {
                    return Err(format!("failed to create server.lock: {err}"));
                }
            }
        }

        let delay_ms = BACKOFF_MS[attempt.min(BACKOFF_MS.len() - 1)];
        attempt += 1;
        thread::sleep(Duration::from_millis(delay_ms));
    }

    if let Some(info) = ping_server(data_dir) {
        return Ok(info);
    }
    Err(format!(
        "concos server did not become ready within {}ms",
        timeout.as_millis()
    ))
}

pub fn ensure_server_running_default(data_dir: &Path) -> Result<Value, String> {
    ensure_server_running(data_dir, START_TIMEOUT)
}

/// Returns the parent process ID when cheaply available, or `None`.
#[cfg(unix)]
pub fn parent_pid() -> Option<u32> {
    let ppid = unsafe { libc::getppid() };
    if ppid > 0 {
        Some(ppid as u32)
    } else {
        None
    }
}

#[cfg(windows)]
pub fn parent_pid() -> Option<u32> {
    // Check known client environment variables first (matches adapters.ts)
    for var in ["CLAUDE_CODE_PID", "CODEX_PID"] {
        if let Ok(val) = env::var(var) {
            if let Ok(pid) = val.trim().parse::<u32>() {
                if pid > 0 {
                    return Some(pid);
                }
            }
        }
    }
    None
}
