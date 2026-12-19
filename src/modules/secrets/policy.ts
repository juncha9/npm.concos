import path from "node:path";
import { findAdapter } from "./format/registry";

/**
 * Which paths the server may touch: inside the project root, and named like a supported format
 * (SCAFFOLD.md section 12, "대상 파일 판정"). Paths are taken and returned relative to the root
 * with "/" separators.
 */

export class PolicyError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "PolicyError";
    }
}

/** Whether a root-relative "/" path names a file some format adapter covers. */
export function isTargetFile(relativePath: string): boolean {
    return findAdapter(relativePath) != null;
}

/**
 * Normalizes a user-supplied path to a root-relative "/" path, or throws PolicyError.
 * Symbolic links are checked by the store, which can see the disk.
 */
export function normalizeTargetPath(root: string, file: string): string {
    if(typeof file !== "string" || file.trim() == "") {
        throw new PolicyError("file path is required");
    }
    if(file.includes("\0") == true) {
        throw new PolicyError("file path contains a NUL character");
    }

    const absolute = path.resolve(root, file);
    const relative = path.relative(root, absolute);
    if(relative == "" || relative.startsWith("..") == true || path.isAbsolute(relative) == true) {
        throw new PolicyError("file must be inside the project root");
    }
    const normalized = relative.split(path.sep).join("/");
    if(isTargetFile(normalized) == false) {
        throw new PolicyError("not a supported file: env, ini/properties, config or credential store files only (see env_files)");
    }
    return normalized;
}
