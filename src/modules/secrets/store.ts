import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { PolicyError, isTargetFile, normalizeTargetPath } from "./policy";

/**
 * File access behind one interface so a remote (SSH) store can be added later.
 * All paths are root-relative with "/" separators and have passed the path policy.
 */
export interface EnvStore {
    /** Supported files under `directory` (root-relative, default the root), sorted. */
    listFiles(directory?: string): Promise<string[]>;
    /** Validates and normalizes a path; throws PolicyError when it is not allowed. */
    resolve(file: string): Promise<string>;
    /** File text, or null when the file does not exist. */
    read(file: string): Promise<string | null>;
    /**
     * Writes `content` only if the file still holds `expected` (null: must not exist yet).
     * Throws ConflictError when it changed in between.
     */
    write(file: string, content: string, expected: string | null): Promise<void>;
}

export class ConflictError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "ConflictError";
    }
}

// directories never scanned: dependencies, version control and build output
const SKIPPED_DIRECTORIES = new Set(["node_modules", ".git", ".hg", ".svn", "lib", "dist", "build", "bin", "obj", ".next"]);
const MAX_SCAN_DEPTH = 6;

// temporary files are named ".env-tweezers-*.tmp", which no format adapter matches
const TEMP_PREFIX = ".env-tweezers-";

export class LocalEnvStore implements EnvStore {
    private readonly root: string;

    constructor(root: string) {
        this.root = path.resolve(root);
    }

    async listFiles(directory?: string): Promise<string[]> {
        let start = this.root;
        if(directory != null && directory != "" && directory != ".") {
            start = path.resolve(this.root, directory);
            const inside = path.relative(this.root, start);
            if(inside.startsWith("..") == true || path.isAbsolute(inside) == true) {
                throw new PolicyError("directory must be inside the project root");
            }
        }

        const found: string[] = [];
        const walk = async (directory: string, depth: number): Promise<void> => {
            let entries: import("node:fs").Dirent[];
            try {
                entries = await fs.readdir(directory, { withFileTypes: true });
            }
            catch {
                return;
            }
            for(const entry of entries) {
                const absolute = path.join(directory, entry.name);
                if(entry.isDirectory() == true) {
                    if(SKIPPED_DIRECTORIES.has(entry.name) == false && depth < MAX_SCAN_DEPTH) {
                        await walk(absolute, depth + 1);
                    }
                    continue;
                }
                if(entry.isFile() == false) {
                    continue;
                }
                const relative = path.relative(this.root, absolute).split(path.sep).join("/");
                if(isTargetFile(relative) == true) {
                    found.push(relative);
                }
            }
        };
        await walk(start, 0);
        found.sort();
        return found;
    }

    async resolve(file: string): Promise<string> {
        const relative = normalizeTargetPath(this.root, file);
        const absolute = path.join(this.root, relative);

        // a link (or a linked parent directory) must not lead outside the root
        let real: string;
        try {
            real = await fs.realpath(absolute);
        }
        catch {
            const parent = await fs.realpath(path.dirname(absolute)).catch(() => null);
            if(parent == null) {
                return relative;
            }
            real = path.join(parent, path.basename(absolute));
        }
        const realRoot = await fs.realpath(this.root);
        const inside = path.relative(realRoot, real);
        if(inside == "" || inside.startsWith("..") == true || path.isAbsolute(inside) == true) {
            throw new PolicyError("file must be inside the project root");
        }
        return relative;
    }

    async read(file: string): Promise<string | null> {
        const absolute = path.join(this.root, file);
        try {
            const text = await fs.readFile(absolute, "utf8");
            return text;
        }
        catch(error: any) {
            if(error?.code == "ENOENT") {
                return null;
            }
            throw error;
        }
    }

    async write(file: string, content: string, expected: string | null): Promise<void> {
        const absolute = path.join(this.root, file);

        // re-read right before writing so a change made in between is not overwritten
        const current = await this.read(file);
        if(current != expected) {
            throw new ConflictError("file changed since it was read; read it again and retry");
        }

        let mode: number | null = null;
        if(current != null) {
            const stat = await fs.stat(absolute);
            mode = stat.mode & 0o777;
        }

        const temporary = path.join(path.dirname(absolute), `${TEMP_PREFIX}${randomBytes(6).toString("hex")}.tmp`);
        try {
            await fs.writeFile(temporary, content, { encoding: "utf8", mode: mode ?? 0o600, flag: "wx" });
            await fs.rename(temporary, absolute);
        }
        catch(error) {
            await fs.rm(temporary, { force: true });
            throw error;
        }
    }
}
