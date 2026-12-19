import { UnsupportedOperationError, type EntryView, type FormatAdapter, type FormatDocument, type InsertOptions } from "../adapter";
import { detectEol } from "../json/keypath";
import { getValueStatus } from "../value-status";

/** A file that is one secret as a whole (a PEM or OpenSSH key); its single key is `content`. */
export const CONTENT_KEY = "content";

const KEY_FILE_NAME = /^id_(rsa|dsa|ecdsa|ed25519)(_sk)?$|\.(pem|key)$/i;

function baseName(relativePath: string): string {
    const parts = relativePath.split("/");
    return parts[parts.length - 1];
}

class OpaqueDocument implements FormatDocument {
    private readonly eol: string;

    constructor(private text: string) {
        this.eol = text == "" ? "\n" : detectEol(text);
    }

    list(): EntryView[] {
        const view: EntryView = { key: CONTENT_KEY, line: 1, status: getValueStatus(this.text), comment: "" };
        const kind = /-----BEGIN ([A-Z0-9 ]+)-----/.exec(this.text);
        if(kind != null) {
            view.detail = kind[1];
        }
        return [view];
    }

    get(key: string): string | null {
        return key == CONTENT_KEY ? this.text : null;
    }

    // written with the file's own line breaks and a final one, which OpenSSH needs to read a key
    set(key: string, value: string): boolean {
        if(key != CONTENT_KEY) {
            return false;
        }
        const lines = value.replace(/\r\n?/g, "\n");
        const text = lines == "" || lines.endsWith("\n") == true ? lines : lines + "\n";
        this.text = text.replace(/\n/g, this.eol);
        return true;
    }

    insert(key: string, value: string, _options: InsertOptions): { line: number; warning?: string } {
        if(key != CONTENT_KEY) {
            throw new UnsupportedOperationError(`this file holds a single key: ${CONTENT_KEY}`);
        }
        this.set(key, value);
        return { line: 1 };
    }

    remove(key: string): number {
        if(key != CONTENT_KEY || this.text == "") {
            return 0;
        }
        this.text = "";
        return 1;
    }

    rename(_from: string, _to: string): number {
        throw new UnsupportedOperationError(`this file holds a single key, ${CONTENT_KEY}, which cannot be renamed`);
    }

    setComment(_key: string, _comment: string[]): boolean {
        throw new UnsupportedOperationError("key files have no comments to edit");
    }

    serialize(): string {
        return this.text;
    }
}

export const opaqueAdapter: FormatAdapter = {
    id: "opaque",
    matches: (relativePath) => KEY_FILE_NAME.test(baseName(relativePath)),
    isValidKey: (key) => key == CONTENT_KEY,
    parse: (text) => new OpaqueDocument(text),
};
