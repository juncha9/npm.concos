// Releases the six concos-mcp-shim-* packages on their own; the root package is released by publish-release.mjs.
import { parseCliArguments, publishShims } from "./publish-release.mjs";

try {
    const parsed = parseCliArguments(process.argv.slice(2),
        "Usage: node scripts/publish-shim.mjs [--shims <dir>] [--dry-run] [--otp <code>] [--root <dir>]\n" +
        "Publishes the shim version in packages/shim-*/package.json when it is not on npm yet. The binaries come from\n" +
        "the GitHub build for tag shim/ver/<version> (created at HEAD and pushed if missing), or from --shims <dir>.\n");
    publishShims(parsed);
}
catch(error) {
    let message = String(error);
    if(error instanceof Error) {
        message = error.message;
    }
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
}
