import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveDataDirectory } from "./_libs/paths";
import { isGlobalInstallation } from "./modules/cli/self-update";
import { syncInstalledShim } from "./modules/cli/shim-resolver";
import { writeRuntimeInfo } from "./modules/server/lifecycle";

const PACKAGE_NAME = "concos-mcp";

export interface PostinstallOptions {
    packageRoot?: string;
    dataDirectory?: string;
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    arch?: string;
}

export interface PostinstallResult {
    ran: boolean;
    reason: "synced" | "skipped_non_global" | "skipped_missing_cli" | "error";
    shimPath: string | null;
    shimUpdated: boolean;
}

function isPackagedUnderNodeModules(cliPath: string): boolean {
    try {
        const real = fs.realpathSync(cliPath);
        const packageRoot = path.dirname(path.dirname(real));
        const modules = path.dirname(packageRoot);
        if(path.basename(real) !== "cli.js" || path.basename(path.dirname(real)) !== "dist") {
            return false;
        }
        if(path.basename(packageRoot) !== PACKAGE_NAME || path.basename(modules) !== "node_modules") {
            return false;
        }
        if(real.split(/[\\/]/).includes("_npx") == true) {
            return false;
        }
        return true;
    }
    catch {
        return false;
    }
}

function shouldRunPostinstall(cliPath: string, env: NodeJS.ProcessEnv): boolean {
    if(isGlobalInstallation(cliPath) == true) {
        return true;
    }
    if(env.npm_config_global === "true" && isPackagedUnderNodeModules(cliPath) == true) {
        return true;
    }
    return false;
}

/**
 * Stages the packaged native shim binary into `<dataDir>/bin/` and refreshes `runtime.json`
 * right after `npm install -g concos-mcp`. Quietly skips dev checkouts, project-local installs,
 * and ephemeral `_npx` caches, and never fails installation on filesystem errors.
 */
export function runPostinstall(options: PostinstallOptions = {}): PostinstallResult {
    try {
        const env = options.env ?? process.env;
        const packageRoot = path.resolve(
            options.packageRoot ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
        );
        const cliPath = path.join(packageRoot, "dist", "cli.js");
        if(fs.existsSync(cliPath) == false) {
            return { ran: false, reason: "skipped_missing_cli", shimPath: null, shimUpdated: false };
        }
        if(shouldRunPostinstall(cliPath, env) == false) {
            return { ran: false, reason: "skipped_non_global", shimPath: null, shimUpdated: false };
        }

        let dataDirectory: string;
        if(options.dataDirectory != null) {
            dataDirectory = options.dataDirectory;
        }
        else if(env.CONCOS_HOME != null && env.CONCOS_HOME !== "") {
            dataDirectory = path.resolve(env.CONCOS_HOME);
        }
        else {
            dataDirectory = resolveDataDirectory();
        }
        const syncResult = syncInstalledShim(dataDirectory, {
            packageRoot: packageRoot,
            env: env,
            platform: options.platform,
            arch: options.arch,
        });
        writeRuntimeInfo(dataDirectory, { cliPath: cliPath });

        return {
            ran: true,
            reason: "synced",
            shimPath: syncResult?.path ?? null,
            shimUpdated: syncResult?.updated ?? false,
        };
    }
    catch {
        return { ran: false, reason: "error", shimPath: null, shimUpdated: false };
    }
}
