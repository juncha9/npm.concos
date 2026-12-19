mod hook;
mod ipc;
mod lifecycle;
mod mcp;
mod paths;

use std::env;
use std::io::{self, Write};
use std::process;

const VERSION: &str = env!("CARGO_PKG_VERSION");

fn platform_tag() -> String {
    let os = match env::consts::OS {
        "windows" => "win32",
        "macos" => "darwin",
        other => other,
    };
    let arch = match env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        other => other,
    };
    format!("{os}-{arch}")
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let code = match args.first().map(String::as_str) {
        Some("--version" | "-v" | "version") => {
            let _ = writeln!(io::stdout(), "concos-shim {VERSION} ({})", platform_tag());
            0
        }
        Some("mcp") => mcp::run(&args[1..]),
        Some("hook") => hook::run(&args[1..]),
        _ => {
            let _ = writeln!(
                io::stderr(),
                "Usage: concos-shim <mcp | hook <kind> --host <host> | --version>"
            );
            1
        }
    };
    process::exit(code);
}
