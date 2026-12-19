import { spawn } from "node:child_process";

// an open command still running after this long is taken to be attached to the browser it started, and counts as success
const OPEN_TIMEOUT_MS = 5000;

function browserCommand(url: string): [string, string[]] {
    if (process.platform === "win32") {
        return ["rundll32.exe", ["url.dll,FileProtocolHandler", url]];
    }
    if (process.platform === "darwin") {
        return ["open", [url]];
    }
    return ["xdg-open", [url]];
}

export function openInDefaultBrowser(url: string): Promise<boolean> {
    const [command, args] = browserCommand(url);

    return new Promise((resolve) => {
        const child = spawn(command, args, { stdio: "ignore", windowsHide: true, detached: true });
        const timer = setTimeout(() => resolve(true), OPEN_TIMEOUT_MS);
        timer.unref();

        child.once("error", () => {
            clearTimeout(timer);
            resolve(false);
        });
        child.once("exit", (code) => {
            clearTimeout(timer);
            resolve(code === 0);
        });
        child.unref();
    });
}
