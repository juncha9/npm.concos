import type { EntryView, FormatAdapter, FormatDocument, InsertOptions } from "../adapter";
import { KEY_PATTERN, findEntry, getValueStatus, insertEntry, listEntries, listInvalidLines, removeEntry, renameEntry, replaceComment, updateValue } from "./edit";
import { parseEnv, serializeEnv } from "./parser";
import type { EnvDocument } from "./parser";

function baseName(relativePath: string): string {
    const parts = relativePath.split("/");
    return parts[parts.length - 1];
}

class DotenvDocument implements FormatDocument {
    constructor(private readonly document: EnvDocument) {
    }

    list(): EntryView[] {
        const views = listEntries(this.document);
        const counts = new Map<string, number>();
        for(const view of views) {
            counts.set(view.key, (counts.get(view.key) ?? 0) + 1);
        }
        return views.map((view) => {
            const item: EntryView = {
                key: view.key,
                line: view.line,
                status: getValueStatus(view.entry.value),
                comment: view.comment.join("\n"),
            };
            if(view.entry.exportPrefix != "") {
                item.exported = true;
            }
            if((counts.get(view.key) ?? 0) > 1) {
                item.duplicate = true;
            }
            return item;
        });
    }

    get(key: string): string | null {
        const entry = findEntry(this.document, key);
        if(entry == null) {
            return null;
        }
        return entry.value;
    }

    set(key: string, value: string): boolean {
        return updateValue(this.document, key, value);
    }

    insert(key: string, value: string, options: InsertOptions): { line: number; warning?: string } {
        const inserted = insertEntry(this.document, { key, value, after: options.after, comment: options.comment });
        const views = listEntries(this.document).filter((view) => view.key == key);
        const result: { line: number; warning?: string } = { line: views[views.length - 1].line };
        if(inserted.afterFound == false) {
            result.warning = `after key not found: ${options.after}; added at the end`;
        }
        return result;
    }

    remove(key: string): number {
        return removeEntry(this.document, key);
    }

    rename(from: string, to: string): number {
        return renameEntry(this.document, from, to);
    }

    setComment(key: string, comment: string[]): boolean {
        return replaceComment(this.document, key, comment);
    }

    serialize(): string {
        return serializeEnv(this.document);
    }

    invalidLines(): number[] {
        return listInvalidLines(this.document);
    }
}

export const dotenvAdapter: FormatAdapter = {
    id: "dotenv",
    matches: (relativePath) => {
        const name = baseName(relativePath);
        return name == ".env" || (name.startsWith(".env.") == true && name.length > ".env.".length);
    },
    isValidKey: (key) => KEY_PATTERN.test(key),
    parse: (text) => new DotenvDocument(parseEnv(text)),
};
