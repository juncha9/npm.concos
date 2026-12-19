import { statSync } from "node:fs";
import { join } from "node:path";
import { formatSize } from "./format";
import { compareText } from "./helpers";
import { listMarkdownPaths } from "./library";
import { COUNT_MAX_FILES, COUNT_MAX_MS } from "./limits";

const LARGEST_FILE_COUNT = 3;
const COUNT_LIMITS = { maxFiles: COUNT_MAX_FILES, maxMs: COUNT_MAX_MS };

export type FolderCheck =
    | { ok: true; files: number; truncated: boolean; totalBytes: number; largest: Array<{ path: string; bytes: number }> }
    | { ok: false; message: string };

export function isFolder(targetPath: string): boolean {
    try {
        return statSync(targetPath).isDirectory();
    }
    catch {
        return false;
    }
}

export function countMarkdownFiles(root: string, exclude: string[]): { files: number; truncated: boolean } | null {
    if(isFolder(root) == false) {
        return null;
    }
    const scan = listMarkdownPaths(root, exclude, COUNT_LIMITS);
    return { files: scan.paths.length, truncated: scan.truncated };
}

export function checkFolder(root: string, exclude: string[]): FolderCheck {
    if(isFolder(root) == false) {
        return { ok: false, message: `The docs folder does not exist or is not a folder: ${root}` };
    }
    const scan = listMarkdownPaths(root, exclude, COUNT_LIMITS);
    const sized = scan.paths.map((relativePath) => {
        let bytes = 0;
        try {
            bytes = statSync(join(root, relativePath)).size;
        }
        catch {
            bytes = 0;
        }
        return { path: relativePath, bytes: bytes };
    });
    sized.sort((left, right) => right.bytes - left.bytes || compareText(left.path, right.path));
    return {
        ok: true,
        files: sized.length,
        truncated: scan.truncated,
        totalBytes: sized.reduce((sum, file) => sum + file.bytes, 0),
        largest: sized.slice(0, LARGEST_FILE_COUNT),
    };
}

export function summarizeCheck(check: FolderCheck): string {
    if(check.ok == false) {
        return "folder not found";
    }
    if(check.truncated == true) {
        return `${check.files}+ files`;
    }
    const label = check.files == 1 ? "1 file" : `${check.files} files`;
    return `${label} · ${formatSize(check.totalBytes)}`;
}
