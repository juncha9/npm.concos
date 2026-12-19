import { isAbsolute, relative, sep } from "node:path";

/** Code-point order comparison so surrogate pairs always sort after BMP characters. */
export function compareText(left: string, right: string): number {
    const shared = Math.min(left.length, right.length);
    for(let index = 0; index < shared; index += 1) {
        const leftUnit = left.charCodeAt(index);
        const rightUnit = right.charCodeAt(index);
        if(leftUnit == rightUnit) {
            continue;
        }
        const leftIsSurrogate = leftUnit >= 0xD800 && leftUnit <= 0xDFFF;
        const rightIsSurrogate = rightUnit >= 0xD800 && rightUnit <= 0xDFFF;
        if(leftIsSurrogate != rightIsSurrogate) {
            return leftIsSurrogate == true ? 1 : -1;
        }
        return leftUnit < rightUnit ? -1 : 1;
    }
    if(left.length < right.length) {
        return -1;
    }
    if(left.length > right.length) {
        return 1;
    }
    return 0;
}

/** True when `target` is strictly inside `root` (lexical check only). */
export function isInside(root: string, target: string): boolean {
    const relativePath = relative(root, target);
    if(relativePath == "" || isAbsolute(relativePath) == true) {
        return false;
    }
    if(relativePath == ".." || relativePath.startsWith(".." + sep) == true) {
        return false;
    }
    return true;
}

function pad(value: number, width: number): string {
    return String(value).padStart(width, "0");
}

/** Local ISO 8601 timestamp with milliseconds and timezone offset. */
export function formatLocalIso(ms: number): string {
    const date = new Date(ms);
    const offsetMinutes = -date.getTimezoneOffset();
    const sign = offsetMinutes < 0 ? "-" : "+";
    const absolute = Math.abs(offsetMinutes);
    const day = `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`;
    const time = `${pad(date.getHours(), 2)}:${pad(date.getMinutes(), 2)}:${pad(date.getSeconds(), 2)}.${pad(date.getMilliseconds(), 3)}`;
    return `${day}T${time}${sign}${pad(Math.floor(absolute / 60), 2)}:${pad(absolute % 60, 2)}`;
}

const SINCE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?(Z|z|[+-]\d{2}(?::?\d{2})?)?)?$/;

/** Parses an ISO 8601 timestamp into epoch ms; date-only or zoneless strings use local time. */
export function parseIsoTime(text: string): number | null {
    const match = SINCE_PATTERN.exec(text.trim());
    if(match == null) {
        return null;
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4] ?? "0");
    const minute = Number(match[5] ?? "0");
    const second = Number(match[6] ?? "0");
    const millisecond = Number((match[7] ?? "0").padEnd(3, "0").slice(0, 3));
    const zone = match[8];
    if(month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) {
        return null;
    }
    const daysInMonth = new Date(Date.UTC(2000 + (year % 400), month, 0)).getUTCDate();
    if(day > daysInMonth) {
        return null;
    }

    if(zone == null) {
        const local = new Date(2000, 0, 1);
        local.setFullYear(year, month - 1, day);
        local.setHours(hour, minute, second, millisecond);
        return local.getTime();
    }

    let offsetMinutes = 0;
    if(zone != "Z" && zone != "z") {
        const digits = zone.slice(1).replace(":", "");
        const offsetHours = Number(digits.slice(0, 2));
        const offsetRest = Number(digits.slice(2, 4) || "0");
        if(offsetHours > 23 || offsetRest > 59) {
            return null;
        }
        offsetMinutes = offsetHours * 60 + offsetRest;
        if(zone[0] == "-") {
            offsetMinutes = -offsetMinutes;
        }
    }
    const utc = new Date(Date.UTC(2000, 0, 1));
    utc.setUTCFullYear(year, month - 1, day);
    utc.setUTCHours(hour, minute, second, millisecond);
    return utc.getTime() - offsetMinutes * 60000;
}
