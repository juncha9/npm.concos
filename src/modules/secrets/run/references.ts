/**
 * `{{KEY}}` references in env_run arguments. Values are looked up in one file and substituted
 * only inside the server, right before the child process starts.
 *
 * Everything up to the closing `}}` is the key, so keys of every format fit:
 * `{{DB_PASSWORD}}`, `{{Jwt.SigningKey}}`, `{{web-01/app/비밀번호}}`. Surrounding spaces are trimmed.
 */

const REFERENCE_PATTERN = /\{\{(.+?)\}\}/g;

/** Key names referenced in the given strings, in first-seen order. */
export function collectReferences(texts: string[]): string[] {
    const keys: string[] = [];
    for(const text of texts) {
        for(const match of text.matchAll(REFERENCE_PATTERN)) {
            const key = match[1].trim();
            if(keys.includes(key) == false) {
                keys.push(key);
            }
        }
    }
    return keys;
}

/** Replaces every reference with its value. Every referenced key must be present in `values`. */
export function substituteReferences(text: string, values: Map<string, string>): string {
    return text.replace(REFERENCE_PATTERN, (_whole, key: string) => values.get(key.trim()) ?? "");
}
