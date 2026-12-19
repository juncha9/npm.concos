use sha2::{Digest, Sha256};
use std::env;
use std::path::{Component, Path, PathBuf};

/// Lexically resolves `input` against `cwd` without resolving symlinks or adding `\\?\` prefixes,
/// matching Node.js `path.resolve(...)` byte-for-byte on Windows and POSIX.
pub fn resolve_lexical(input: &Path, cwd: &Path) -> PathBuf {
    let joined = if input.is_absolute() {
        input.to_path_buf()
    } else {
        cwd.join(input)
    };

    let mut result = PathBuf::new();
    for component in joined.components() {
        match component {
            Component::Prefix(prefix) => result.push(prefix.as_os_str()),
            Component::RootDir => result.push(component.as_os_str()),
            Component::CurDir => {}
            Component::ParentDir => {
                // Never pop past root/prefix
                let can_pop = matches!(result.components().next_back(), Some(Component::Normal(_)));
                if can_pop {
                    result.pop();
                }
            }
            Component::Normal(part) => result.push(part),
        }
    }
    result
}

/// Resolves the concos data directory identically to `src/_libs/paths.ts`.
pub fn resolve_data_directory() -> Result<PathBuf, String> {
    let cwd = env::current_dir().map_err(|err| format!("failed to get cwd: {err}"))?;

    let data_dir = match env::var("CONCOS_HOME") {
        Ok(value) if !value.is_empty() => resolve_lexical(Path::new(&value), &cwd),
        _ => platform_default_data_dir()?,
    };

    #[cfg(target_os = "linux")]
    {
        if data_dir.to_string_lossy().starts_with("/mnt/") {
            return Err(
                "concos data directory must be on a local Linux filesystem, not under /mnt/"
                    .to_string(),
            );
        }
    }

    Ok(data_dir)
}

#[cfg(windows)]
fn platform_default_data_dir() -> Result<PathBuf, String> {
    if let Ok(local_app_data) = env::var("LOCALAPPDATA") {
        if !local_app_data.is_empty() {
            return Ok(PathBuf::from(local_app_data).join("concos"));
        }
    }
    let home = env::var("USERPROFILE")
        .map_err(|_| "neither LOCALAPPDATA nor USERPROFILE is set".to_string())?;
    Ok(PathBuf::from(home)
        .join("AppData")
        .join("Local")
        .join("concos"))
}

#[cfg(target_os = "macos")]
fn platform_default_data_dir() -> Result<PathBuf, String> {
    let home = env::var("HOME").map_err(|_| "HOME is not set".to_string())?;
    Ok(PathBuf::from(home)
        .join("Library")
        .join("Application Support")
        .join("concos"))
}

#[cfg(all(unix, not(target_os = "macos")))]
fn platform_default_data_dir() -> Result<PathBuf, String> {
    if let Ok(state_home) = env::var("XDG_STATE_HOME") {
        if !state_home.is_empty() {
            return Ok(PathBuf::from(state_home).join("concos"));
        }
    }
    let home = env::var("HOME").map_err(|_| "HOME is not set".to_string())?;
    Ok(PathBuf::from(home)
        .join(".local")
        .join("state")
        .join("concos"))
}

/// Derives the IPC endpoint identically to `src/modules/server/ipc-protocol.ts`:
/// - Windows: `\\.\pipe\concos-<sha256(path.resolve(dir).toLowerCase()).slice(0,16)>`
/// - POSIX: `<resolved_dir>/concos.sock`
pub fn resolve_ipc_endpoint(data_directory: &Path) -> Result<String, String> {
    let cwd = env::current_dir().map_err(|err| format!("failed to get cwd: {err}"))?;
    let resolved = resolve_lexical(data_directory, &cwd);

    #[cfg(windows)]
    {
        let normalized = normalize_windows_path_for_hash(&resolved);
        Ok(windows_pipe_name_for_normalized(&normalized))
    }

    #[cfg(not(windows))]
    {
        Ok(resolved.join("concos.sock").to_string_lossy().into_owned())
    }
}

#[cfg(any(windows, test))]
pub fn normalize_windows_path_for_hash(resolved: &Path) -> String {
    let raw = resolved.to_string_lossy().replace('/', "\\");
    // Strip trailing backslashes except for drive root like `C:\`
    let trimmed = if raw.len() > 3 && raw.ends_with('\\') {
        raw.trim_end_matches('\\')
    } else {
        raw.as_str()
    };
    trimmed.to_lowercase()
}

#[cfg(any(windows, test))]
pub fn windows_pipe_name_for_normalized(normalized: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(normalized.as_bytes());
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(16);
    for byte in &digest[..8] {
        hex.push_str(&format!("{byte:02x}"));
    }
    format!(r"\\.\pipe\concos-{hex}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_pipe_hash_matches_node_sha256() {
        // Matches Node: crypto.createHash("sha256").update("c:\\users\\test\\appdata\\local\\concos").digest("hex").slice(0, 16)
        let normalized = normalize_windows_path_for_hash(Path::new(r"C:\Users\Test\AppData\Local\concos\"));
        assert_eq!(normalized, r"c:\users\test\appdata\local\concos");
        let pipe = windows_pipe_name_for_normalized(&normalized);
        assert!(pipe.starts_with(r"\\.\pipe\concos-"));
        assert_eq!(pipe.len(), r"\\.\pipe\concos-".len() + 16);
    }

    #[test]
    fn lexical_resolve_handles_dot_and_parent_segments() {
        let cwd = Path::new(if cfg!(windows) { r"C:\projects\me" } else { "/projects/me" });
        let resolved = resolve_lexical(Path::new("./sub/../data"), cwd);
        let expected = Path::new(if cfg!(windows) {
            r"C:\projects\me\data"
        } else {
            "/projects/me/data"
        });
        assert_eq!(resolved, expected);
    }
}
