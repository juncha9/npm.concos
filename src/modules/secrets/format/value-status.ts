import type { ValueStatus } from "./adapter";

// values that only hold a place for a real secret; one place for every format
const PLACEHOLDER_PATTERN = /^(change[_\-]?me|replace[_\-]?me|must[_\-]?override.*|todo|fixme|tbd|placeholder|x{3,}|\*{3,}|<[^>]*>|\{\{[^}]*\}\}|your[_\-].*|insert[_\-].*)$/i;

export function getValueStatus(value: string): ValueStatus {
    const trimmed = value.trim();
    if(trimmed == "") {
        return "empty";
    }
    if(PLACEHOLDER_PATTERN.test(trimmed) == true) {
        return "placeholder";
    }
    return "set";
}
