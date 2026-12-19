/**
 * Masks env values in command output. Each value is matched as written, base64-encoded and
 * URL-encoded, and replaced with `***KEY***`, longest form first.
 */

// values of keys that were not referenced are masked only from this length on;
// shorter ones (ports, flags) would erase ordinary output
export const UNREFERENCED_MIN_LENGTH = 8;

export interface SecretForm {
    key: string;
    text: string;
}

/**
 * Forms to mask: every non-empty referenced value, and every other value of at least
 * UNREFERENCED_MIN_LENGTH characters. Sorted longest first.
 */
export function buildSecretForms(values: Map<string, string>, referenced: string[]): SecretForm[] {
    const forms: SecretForm[] = [];
    const seen = new Set<string>();
    for(const [key, value] of values) {
        if(value == "") {
            continue;
        }
        if(referenced.includes(key) == false && value.length < UNREFERENCED_MIN_LENGTH) {
            continue;
        }
        const encodings = [value, Buffer.from(value, "utf8").toString("base64"), encodeURIComponent(value)];
        for(const text of encodings) {
            if(seen.has(text) == true) {
                continue;
            }
            seen.add(text);
            forms.push({ key, text });
        }
    }
    forms.sort((left, right) => right.text.length - left.text.length);
    return forms;
}

/** Longest form, in UTF-8 bytes; the margin an output tail must keep to see a whole value. */
export function longestFormBytes(forms: SecretForm[]): number {
    let longest = 0;
    for(const form of forms) {
        longest = Math.max(longest, Buffer.byteLength(form.text, "utf8"));
    }
    return longest;
}

export function redact(text: string, forms: SecretForm[]): string {
    let result = text;
    for(const form of forms) {
        result = result.split(form.text).join(`***${form.key}***`);
    }
    return result;
}

/**
 * Drops the start of a truncated output when it is the tail end of a value cut by truncation,
 * which the whole-value match in redact() cannot see.
 */
export function stripCutValue(text: string, forms: SecretForm[]): string {
    let cut = 0;
    for(const form of forms) {
        for(let length = form.text.length - 1; length > cut; length -= 1) {
            if(text.startsWith(form.text.slice(form.text.length - length)) == true) {
                cut = length;
                break;
            }
        }
    }
    return text.slice(cut);
}
