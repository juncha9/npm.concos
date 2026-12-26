import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** The copies of proposal files, one per content, named by its SHA-256. */
export class ProposalFileStore {
    private readonly directory: string;

    constructor(dataDirectory: string) {
        this.directory = path.join(dataDirectory, "proposals", "files");
    }

    private pathOf(sha256: string): string {
        return path.join(this.directory, sha256.slice(0, 2), sha256);
    }

    /** Copies a file in, unless its content is already here. */
    keep(source: string): { sha256: string; bytes: number } {
        const content = fs.readFileSync(source);
        const sha256 = createHash("sha256").update(content).digest("hex");
        const target = this.pathOf(sha256);
        // an incomplete copy from a stopped process has another size
        if(fs.statSync(target, { throwIfNoEntry: false })?.size != content.length) {
            fs.mkdirSync(path.dirname(target), { recursive: true });
            const temporary = `${target}.tmp-${process.pid}`;
            fs.writeFileSync(temporary, content);
            fs.renameSync(temporary, target);
        }
        return { sha256: sha256, bytes: content.length };
    }

    read(sha256: string): Buffer | null {
        try {
            return fs.readFileSync(this.pathOf(sha256));
        }
        catch {
            return null;
        }
    }

    remove(sha256: string): void {
        fs.rmSync(this.pathOf(sha256), { force: true });
    }
}
