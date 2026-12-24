import { execFile } from "node:child_process";
import { NODE_FLAGS } from "../../_defs";
import { $logger } from "../../_libs/logger";
import { compareVersions, CONCOS_VERSION } from "../../_libs/version";

const VERIFY_TIMEOUT_MS = 15_000;

/** Whether the concos at `cliPath` starts and reports `version`; an install still copying its files does not. */
export function runsVersion(cliPath: string, version: string): Promise<boolean> {
    return new Promise((resolve) => {
        execFile(
            process.execPath,
            [...NODE_FLAGS, cliPath, "--version"],
            { timeout: VERIFY_TIMEOUT_MS, windowsHide: true },
            (error, stdout) => {
                resolve(error == null && stdout.trim() == version);
            },
        );
    });
}

export interface SelfReplacerOptions {
    /** The version installed on disk where this server was started from. */
    installed: { read(): string | null };
    /** Whether a restart now would cut nothing off. */
    isQuiet: () => boolean;
    verify: (version: string) => Promise<boolean>;
    replace: () => Promise<void>;
    /** Called when a newer version is first seen, so open boards can show it. */
    onFound: () => void;
}

/**
 * Lets a running server give way to a newer install: `npm install -g` replaces the files under it,
 * while its code stays as it was. Call `check` on a timer.
 *
 * A version is taken only from the second check that sees it, since npm may still be writing.
 */
export class SelfReplacer {
    private seen: string | null = null;
    private checking = false;
    private replacing = false;

    constructor(private readonly options: SelfReplacerOptions) {}

    /** The installed version when it is newer than this server's, else null. */
    newerVersion(): string | null {
        const version = this.options.installed.read();
        if(version == null || compareVersions(version, CONCOS_VERSION) <= 0) {
            return null;
        }
        return version;
    }

    async check(): Promise<void> {
        if(this.checking == true || this.replacing == true) {
            return;
        }
        const version = this.newerVersion();
        if(version != this.seen) {
            this.seen = version;
            if(version != null) {
                this.options.onFound();
            }
            return;
        }
        if(version == null || this.options.isQuiet() == false) {
            return;
        }

        this.checking = true;
        try {
            const runs = await this.options.verify(version);
            if(runs == false) {
                $logger.warn(`concos ${version} is installed but did not start; keeping ${CONCOS_VERSION}`);
                return;
            }
            // a request may have come in while the new version was tried
            if(this.options.isQuiet() == false) {
                return;
            }
            this.replacing = true;
            $logger.info(`replacing concos server ${CONCOS_VERSION} with the installed ${version}`);
            await this.options.replace();
        }
        catch(ex) {
            $logger.error(ex, `replacing the server with concos ${version} failed`);
        }
        finally {
            this.checking = false;
        }
    }
}
