import fs from "node:fs";
import path from "node:path";
import { RoomError } from "../store/room-error";
import { MAX_VERSION_BYTES, MAX_VERSION_FILES } from "./limits";

/** The files a page may bring, with the type each is served as. Any other name is never copied. */
export const PAGE_FILE_TYPES: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".avif": "image/avif",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
};

/** Extensions of the images, video and sound among them, without the dot. */
const MEDIA_EXTENSIONS = Object.entries(PAGE_FILE_TYPES)
    .filter(([, type]) => /^(?:image|video|audio)\//.test(type) == true)
    .map(([extension]) => extension.slice(1));

export interface CollectedFile {
    /** Path under the collected root with `/`, as the page's own relative links reach it. */
    path: string;
    source: string;
    bytes: number;
}

export interface CollectedPage {
    /** The page itself, one of `files`. */
    page: string;
    files: CollectedFile[];
    /** References as written that lead to no file that can be copied: they will not show. A `*` stands for what a script fills in. */
    missing: string[];
    /** Addresses on other hosts the page loads from; the console's page view reaches none. */
    external: string[];
}

interface References {
    /** Attributes and CSS: the page asks for these, so one that is not there is worth telling. */
    asked: string[];
    /** File names in script text: taken when the file is there, ignored otherwise. */
    mentioned: string[];
    /** The fixed parts of names scripts put together at run time. */
    built: BuiltName[];
}

interface BuiltName {
    /** The part before the first value, e.g. `shots/k`; empty when the name starts with a value. */
    start: string;
    /** The ending after the values, e.g. `.webp`; empty when none follows. */
    extension: string;
}

/** Where the console serves the look of a page that brings no styles, under the one path such a page may load from. */
export const DOCUMENT_STYLES = "/proposals/document.css";

const REMOTE = /^(?:https?:)?\/\//i;
const OTHER_SCHEME = /^[a-z][a-z\d+.-]*:/i;
const SCRIPT_FILE_NAME = /["'`]([^"'`\s<>${}]{1,300}\.(?:css|js|mjs|json|svg|png|jpe?g|webp|gif|avif|woff2?|ttf|otf|mp4|webm|mp3|wav))(?:[?#][^"'`]*)?["'`]/gi;

const MEDIA = MEDIA_EXTENSIONS.join("|");
/** `'shots/k' + number + '.webp'` or `shots/${name}.webp`: a path cut off by a quote or a value, and the ending it gets. */
const BUILT_PATH = new RegExp(`(?:^|["'\`(=\\s])([^\\s"'\`<>(){}$=:;,?#]{0,300}/[^\\s"'\`<>(){}$=:;,?#/]{0,100})(?:["'\`](?=(?:\\s*\\+[^;\\n]{0,120}?\\.(${MEDIA})\\b)?)|\\$\\{(?=(?:[^;\\n]{0,120}?\\.(${MEDIA})\\b)?))`, "gi");
/** `name + '.webp'` or `${name}.webp`: an ending that follows a value. */
const BUILT_ENDING = new RegExp(`(?:\\+\\s*["'\`][\\w.-]{0,100}|\\$\\{[^}]{0,200}\\}[\\w.-]{0,100}|["'\`])\\.(${MEDIA})\\b`, "gi");

function cssReferences(text: string): string[] {
    const found: string[] = [];
    for(const match of text.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]+))\s*\)/gi)) {
        found.push(match[1] ?? match[2] ?? match[3]);
    }
    for(const match of text.matchAll(/@import\s+(?:"([^"]+)"|'([^']+)')/gi)) {
        found.push(match[1] ?? match[2]);
    }
    return found;
}

function scriptReferences(text: string): string[] {
    return [...text.matchAll(SCRIPT_FILE_NAME)].map((match) => match[1]);
}

/**
 * What can be known of the names a script puts together at run time. Once it does, every word in
 * quotes may be the folder it joins in (`const FOLDER = "shots"`), so those count as starts too.
 */
function builtNames(text: string): BuiltName[] {
    const found: BuiltName[] = [];
    for(const match of text.matchAll(BUILT_PATH)) {
        const extension = match[2] ?? match[3];
        found.push({ start: match[1], extension: extension == null ? "" : `.${extension}` });
    }
    const endings = new Set([...text.matchAll(BUILT_ENDING)].map((match) => `.${match[1].toLowerCase()}`));
    if(endings.size > 0) {
        for(const match of text.matchAll(/["'`]([\w./-]{0,99}[\w.-])(?=["'`])/g)) {
            found.push({ start: `${match[1]}/`, extension: "" });
        }
    }
    for(const extension of endings) {
        found.push({ start: "", extension: extension });
    }
    return found;
}

function htmlReferences(html: string): References {
    const mentioned: string[] = [];
    const built: BuiltName[] = [];
    // a script's own text can hold markup with names still to be filled in; read it as script
    const markup = html
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>)/gi, (_whole, open: string, body: string, close: string) => {
            mentioned.push(...scriptReferences(body));
            built.push(...builtNames(body));
            return `${open}${close}`;
        });
    const asked = cssReferences(markup.replaceAll("&quot;", "\""));
    for(const tag of markup.matchAll(/<([a-z][a-z\d-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
        const name = tag[1].toLowerCase();
        for(const attribute of tag[2].matchAll(/([a-z][a-z\d:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) {
            const key = attribute[1].toLowerCase();
            const value = (attribute[2] ?? attribute[3] ?? attribute[4]).replaceAll("&amp;", "&").trim();
            if(key == "src" || key == "poster" || (key == "href" && (name == "link" || name == "image" || name == "use")) || key == "xlink:href") {
                asked.push(value);
            }
            else if(key == "srcset") {
                asked.push(...value.split(/,\s+/).map((part) => part.trim().split(/\s+/)[0]));
            }
            else if(/^(?:on|data-)/.test(key) == true) {
                // an event's script, or a name a script reads from the element
                mentioned.push(...scriptReferences(`"${value}"`));
                built.push(...builtNames(value));
            }
        }
    }
    return { asked: asked, mentioned: mentioned, built: built };
}

function referencesOf(file: string, text: string): References {
    const extension = path.extname(file).toLowerCase();
    if(extension == ".html" || extension == ".htm") {
        return htmlReferences(text);
    }
    if(extension == ".css") {
        return { asked: cssReferences(text), mentioned: [], built: [] };
    }
    if(extension == ".js" || extension == ".mjs") {
        return { asked: [], mentioned: scriptReferences(text), built: builtNames(text) };
    }
    return { asked: [], mentioned: [], built: [] };
}

/**
 * An explanation written without styles of its own gets the console's document look: the page as it
 * is, behind a link to the style sheet the console serves (DOCUMENT_STYLES). Any other page is null.
 */
export function withDocumentStyles(html: string): string | null {
    if(/<style\b|\bstyle\s*=|<link\b[^>]*\bstylesheet\b/i.test(html.replace(/<!--[\s\S]*?-->/g, "")) == true) {
        return null;
    }
    const body = html.replace(/^\uFEFF?\s*<!doctype[^>]*>/i, "");
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${DOCUMENT_STYLES}">\n${body}`;
}

/** The real path of a regular file of a kind pages bring that lies under `root`, or null. */
function allowedFile(root: string, file: string): string | null {
    if(PAGE_FILE_TYPES[path.extname(file).toLowerCase()] == null) {
        return null;
    }
    try {
        const real = fs.realpathSync.native(file);
        const inside = path.relative(root, real);
        if(inside.startsWith("..") == true || path.isAbsolute(inside) == true || fs.statSync(real).isFile() == false) {
            return null;
        }
        if(PAGE_FILE_TYPES[path.extname(real).toLowerCase()] == null) {
            return null;
        }
        return real;
    }
    catch {
        return null;
    }
}

/** Images, video and sound in the folder whose path from it begins with `start`; in folders below only when `deep`. */
function mediaIn(folder: string, start: string, deep: boolean): string[] {
    const found: string[] = [];
    const walk = (inside: string): void => {
        for(const entry of fs.readdirSync(path.join(folder, inside), { withFileTypes: true })) {
            const name = `${inside}${entry.name}`;
            if(found.length > MAX_VERSION_FILES || entry.name.startsWith(".") == true || name.toLowerCase().startsWith(start.toLowerCase()) == false) {
                continue;
            }
            if(entry.isDirectory() == true) {
                if(deep == true) {
                    walk(`${name}/`);
                }
            }
            else if(MEDIA_EXTENSIONS.includes(path.extname(entry.name).slice(1).toLowerCase()) == true) {
                found.push(path.join(folder, name));
            }
        }
    };
    walk("");
    return found;
}

/**
 * The page and every file it needs to look as it does on disk. Files may lie in the page's folder
 * or beside it, one folder up at most, so a page cannot pull in the rest of the disk.
 *
 * Flow:
 *  1) Resolve the page and the root its files may lie under
 *  2) Follow references from the page through its style sheets, scripts and framed pages
 *  3) Add the files and folders named beside it
 *  4) Add the images whose names scripts put together, found by the parts that are fixed
 */
export function collectPage(pagePath: string, extraPaths: string[] = []): CollectedPage {
    // (1) Page and root
    if(path.isAbsolute(pagePath) == false) {
        throw new RoomError("page must be an absolute path to an HTML file");
    }
    let page: string;
    try {
        page = fs.realpathSync.native(pagePath);
    }
    catch {
        throw new RoomError(`no file at ${pagePath}`);
    }
    if(/\.html?$/i.test(page) == false || fs.statSync(page).isFile() == false) {
        throw new RoomError(`page must be an HTML file: ${pagePath}`);
    }
    const pageFolder = path.dirname(page);
    const root = path.dirname(pageFolder);
    const files = new Map<string, CollectedFile>();
    const missing = new Set<string>();
    const external = new Set<string>();
    let totalBytes = 0;
    const queue: string[] = [];
    const built = new Map<string, BuiltName & { from: string }>();

    const add = (real: string): void => {
        const key = path.relative(root, real).replaceAll(path.sep, "/");
        if(files.has(key) == true) {
            return;
        }
        const bytes = fs.statSync(real).size;
        totalBytes += bytes;
        files.set(key, { path: key, source: real, bytes: bytes });
        if(totalBytes > MAX_VERSION_BYTES || files.size > MAX_VERSION_FILES) {
            throw new RoomError(`the page brings more than ${MAX_VERSION_BYTES / 1024 / 1024} MB or ${MAX_VERSION_FILES} files; shrink its images or split it`);
        }
        queue.push(real);
    };
    const follow = (from: string, reference: string, asked: boolean): void => {
        if(REMOTE.test(reference) == true) {
            if(asked == true) {
                external.add(reference.slice(0, 200));
            }
            return;
        }
        const bare = reference.split(/[?#]/)[0];
        if(bare == "" || OTHER_SCHEME.test(reference) == true) {
            return;
        }
        let decoded = bare;
        try {
            decoded = decodeURI(bare);
        }
        catch {
            // not an encoded name; use it as written
        }
        const real = decoded.startsWith("/") == true ? null : allowedFile(root, path.resolve(from, decoded));
        if(real != null) {
            add(real);
        }
        else if(asked == true) {
            missing.add(reference.slice(0, 200));
        }
    };

    // (2) References
    add(page);
    for(let file = queue.shift(); file != null; file = queue.shift()) {
        if(/\.(?:html?|css|m?js)$/i.test(file) == false) {
            continue;
        }
        const references = referencesOf(file, fs.readFileSync(file, "utf8"));
        // a script's file names resolve against the page that runs it, a style sheet's against itself
        const from = /\.m?js$/i.test(file) == true ? pageFolder : path.dirname(file);
        for(const reference of references.asked) {
            follow(from, reference, true);
        }
        for(const reference of references.mentioned) {
            follow(from, reference, false);
        }
        for(const name of references.built) {
            built.set(`${from}|${name.start}|${name.extension}`, { ...name, from: from });
        }
    }

    // (3) Named beside it
    const addNamed = (target: string): void => {
        const stat = fs.statSync(target, { throwIfNoEntry: false });
        if(stat?.isDirectory() == true) {
            for(const name of fs.readdirSync(target)) {
                if(name.startsWith(".") == false) {
                    addNamed(path.join(target, name));
                }
            }
            return;
        }
        const real = allowedFile(root, target);
        if(real != null) {
            add(real);
        }
    };
    for(const extra of extraPaths) {
        const target = path.resolve(pageFolder, extra);
        if(fs.existsSync(target) == false) {
            throw new RoomError(`files: nothing at ${extra}`);
        }
        const before = files.size;
        addNamed(target);
        if(files.size == before && allowedFile(root, target) == null) {
            missing.add(extra);
        }
    }

    // (4) Names put together at run time
    for(const name of built.values()) {
        const cut = name.start.lastIndexOf("/") + 1;
        const folder = path.resolve(name.from, name.start.slice(0, cut));
        const inside = path.relative(root, folder);
        let found: string[] = [];
        if(name.start.startsWith("/") == false && inside.startsWith("..") == false && path.isAbsolute(inside) == false
            && fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory() == true) {
            // the page's own folder and the one above can hold a whole project: only what lies directly there
            const deep = folder != root && folder != pageFolder;
            found = mediaIn(folder, name.start.slice(cut), deep)
                .filter((file) => cut > 0 || path.extname(file).toLowerCase() == name.extension)
                .map((file) => allowedFile(root, file))
                .filter((file) => file != null);
        }
        const fresh = found.filter((file) => files.has(path.relative(root, file).replaceAll(path.sep, "/")) == false);
        const bytes = fresh.reduce((sum, file) => sum + fs.statSync(file).size, 0);
        const pattern = `${name.start}*${name.extension}`;
        if(totalBytes + bytes > MAX_VERSION_BYTES || files.size + fresh.length > MAX_VERSION_FILES) {
            // a guess must not refuse a page that may not need all of them
            missing.add(`${pattern} (too many to copy by guess; name the ones it shows in files)`);
            continue;
        }
        fresh.forEach(add);
        const shown = cut > 0 ? found.length > 0 : [...files.keys()].some((file) => file.toLowerCase().endsWith(name.extension));
        if(shown == false && name.extension != "" && PAGE_FILE_TYPES[path.extname(name.start).toLowerCase()] == null) {
            missing.add(pattern);
        }
    }

    return {
        page: path.relative(root, page).replaceAll(path.sep, "/"),
        files: [...files.values()],
        missing: [...missing],
        external: [...external],
    };
}
