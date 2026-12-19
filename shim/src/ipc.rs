use serde_json::{json, Value};
use std::io::{self, BufRead, BufReader, Write};
use std::time::{Duration, Instant};

pub const MAX_IPC_FRAME_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug)]
pub enum IpcError {
    Io(io::Error),
    Remote { code: String, message: String },
    Protocol(String),
}

impl std::fmt::Display for IpcError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            IpcError::Io(err) => write!(f, "IPC I/O error: {err}"),
            IpcError::Remote { code, message } => write!(f, "IPC remote error [{code}]: {message}"),
            IpcError::Protocol(msg) => write!(f, "IPC protocol error: {msg}"),
        }
    }
}

impl From<io::Error> for IpcError {
    fn from(err: io::Error) -> Self {
        IpcError::Io(err)
    }
}

#[cfg(windows)]
mod platform {
    use std::ffi::OsStr;
    use std::fs::{File, OpenOptions};
    use std::io;
    use std::os::windows::ffi::OsStrExt;
    use std::thread;
    use std::time::{Duration, Instant};

    const ERROR_PIPE_BUSY: i32 = 231;

    #[link(name = "kernel32")]
    extern "system" {
        fn WaitNamedPipeW(lp_named_pipe_name: *const u16, n_time_out: u32) -> i32;
    }

    pub struct RawPipe {
        file: File,
    }

    impl RawPipe {
        pub fn connect(endpoint: &str, timeout: Duration) -> io::Result<Self> {
            let deadline = Instant::now() + timeout;
            let wide: Vec<u16> = OsStr::new(endpoint).encode_wide().chain(Some(0)).collect();

            loop {
                match OpenOptions::new().read(true).write(true).open(endpoint) {
                    Ok(file) => return Ok(Self { file }),
                    Err(err) if err.raw_os_error() == Some(ERROR_PIPE_BUSY) => {
                        let now = Instant::now();
                        if now >= deadline {
                            return Err(err);
                        }
                        let remaining_ms = (deadline - now).as_millis().min(500) as u32;
                        unsafe {
                            WaitNamedPipeW(wide.as_ptr(), remaining_ms.max(10));
                        }
                        thread::sleep(Duration::from_millis(10));
                    }
                    Err(err) => return Err(err),
                }
            }
        }

        pub fn try_clone(&self) -> io::Result<File> {
            self.file.try_clone()
        }
    }
}

#[cfg(unix)]
mod platform {
    use std::io;
    use std::os::unix::net::UnixStream;
    use std::time::Duration;

    pub struct RawPipe {
        stream: UnixStream,
    }

    impl RawPipe {
        pub fn connect(endpoint: &str, _timeout: Duration) -> io::Result<Self> {
            let stream = UnixStream::connect(endpoint)?;
            Ok(Self { stream })
        }

        pub fn try_clone(&self) -> io::Result<UnixStream> {
            self.stream.try_clone()
        }
    }
}

/// Synchronous NDJSON IPC client over Windows Named Pipe or POSIX Unix Domain Socket.
pub struct IpcConnection {
    #[cfg(windows)]
    reader: BufReader<std::fs::File>,
    #[cfg(windows)]
    writer: std::fs::File,

    #[cfg(unix)]
    reader: BufReader<std::os::unix::net::UnixStream>,
    #[cfg(unix)]
    writer: std::os::unix::net::UnixStream,

    next_id: u64,
}

impl IpcConnection {
    pub fn connect(endpoint: &str, timeout: Duration) -> Result<Self, IpcError> {
        let pipe = platform::RawPipe::connect(endpoint, timeout)?;
        let read_handle = pipe.try_clone()?;
        let write_handle = pipe.try_clone()?;
        Ok(Self {
            reader: BufReader::new(read_handle),
            writer: write_handle,
            next_id: 0,
        })
    }

    pub fn call(&mut self, request_type: &str, payload: Option<Value>) -> Result<Value, IpcError> {
        self.next_id += 1;
        let id = format!("req_{}", self.next_id);

        let frame = match payload {
            Some(value) => json!({ "id": id, "type": request_type, "payload": value }),
            None => json!({ "id": id, "type": request_type }),
        };
        let mut encoded = serde_json::to_string(&frame)
            .map_err(|err| IpcError::Protocol(format!("failed to encode frame: {err}")))?;
        if encoded.len() > MAX_IPC_FRAME_BYTES {
            return Err(IpcError::Protocol("outbound IPC frame exceeds 2 MiB".to_string()));
        }
        encoded.push('\n');

        self.writer.write_all(encoded.as_bytes())?;
        self.writer.flush()?;

        loop {
            let line = read_bounded_line(&mut self.reader, MAX_IPC_FRAME_BYTES)?;
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let parsed: Value = serde_json::from_str(trimmed)
                .map_err(|err| IpcError::Protocol(format!("invalid IPC JSON: {err}")))?;

            // Ignore server push frames while waiting for our response id
            if parsed.get("type").and_then(Value::as_str) == Some("push") {
                continue;
            }

            if parsed.get("id").and_then(Value::as_str) != Some(id.as_str()) {
                continue;
            }

            if parsed.get("ok").and_then(Value::as_bool) == Some(true) {
                return Ok(parsed.get("result").cloned().unwrap_or(Value::Null));
            }

            let code = parsed
                .get("error")
                .and_then(|e| e.get("code"))
                .and_then(Value::as_str)
                .unwrap_or("INTERNAL_ERROR")
                .to_string();
            let message = parsed
                .get("error")
                .and_then(|e| e.get("message"))
                .and_then(Value::as_str)
                .unwrap_or("IPC request failed")
                .to_string();
            return Err(IpcError::Remote { code, message });
        }
    }
}

fn read_bounded_line<R: BufRead>(reader: &mut R, max_bytes: usize) -> Result<String, IpcError> {
    let mut buf = Vec::with_capacity(256);
    loop {
        let available = reader.fill_buf()?;
        if available.is_empty() {
            if buf.is_empty() {
                return Err(IpcError::Io(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "IPC connection closed",
                )));
            }
            break;
        }
        if let Some(pos) = available.iter().position(|&b| b == b'\n') {
            if buf.len() + pos > max_bytes {
                return Err(IpcError::Protocol("inbound IPC frame exceeds 2 MiB".to_string()));
            }
            buf.extend_from_slice(&available[..pos]);
            reader.consume(pos + 1);
            break;
        }
        if buf.len() + available.len() > max_bytes {
            return Err(IpcError::Protocol("inbound IPC frame exceeds 2 MiB".to_string()));
        }
        buf.extend_from_slice(available);
        let len = available.len();
        reader.consume(len);
    }
    if buf.last() == Some(&b'\r') {
        buf.pop();
    }
    String::from_utf8(buf).map_err(|err| IpcError::Protocol(format!("invalid UTF-8 in IPC frame: {err}")))
}

#[allow(dead_code)]
pub fn connect_with_retry(endpoint: &str, timeout: Duration) -> Result<IpcConnection, IpcError> {
    let deadline = Instant::now() + timeout;
    loop {
        match IpcConnection::connect(endpoint, Duration::from_millis(400)) {
            Ok(conn) => return Ok(conn),
            Err(err) => {
                if Instant::now() >= deadline {
                    return Err(err);
                }
                std::thread::sleep(Duration::from_millis(30));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_bounded_line_rejects_oversized_frame() {
        let mut data = vec![b'a'; 128];
        data.push(b'\n');
        let mut cursor = BufReader::new(io::Cursor::new(data));
        let err = read_bounded_line(&mut cursor, 64).unwrap_err();
        assert!(matches!(err, IpcError::Protocol(_)));
    }

    #[test]
    fn read_bounded_line_strips_crlf() {
        let mut cursor = BufReader::new(io::Cursor::new(b"{\"ok\":true}\r\n".to_vec()));
        let line = read_bounded_line(&mut cursor, 1024).unwrap();
        assert_eq!(line, "{\"ok\":true}");
    }
}
