export interface PageEntry {
    file: string;
    key: string;
    token: string;
    multiline: boolean;
    failed: boolean;
}

export interface PageModel {
    pageToken: string;
    entries: PageEntry[];
    notice?: string;
}

export const VALUE_FIELD_PREFIX = "v.";

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

const STYLE = `
body { font-family: system-ui, sans-serif; max-width: 40rem; margin: 2rem auto; padding: 0 1rem; color: #1f2328; }
h1 { font-size: 1.25rem; }
.notice { padding: 0.75rem 1rem; background: #f6f8fa; border-radius: 6px; }
.item { border: 1px solid #d0d7de; border-radius: 6px; padding: 1rem; margin: 1rem 0; }
.target { margin: 0 0 0.5rem; }
.file { color: #59636e; }
.key { font-family: ui-monospace, monospace; font-weight: 600; }
.failed { color: #d1242f; margin: 0 0 0.5rem; }
.hint { color: #59636e; }
input[type=password] { width: 100%; box-sizing: border-box; padding: 0.4rem; font-family: ui-monospace, monospace; }
textarea { width: 100%; box-sizing: border-box; min-height: 10rem; padding: 0.4rem; font-family: ui-monospace, monospace; color: transparent; caret-color: #1f2328; resize: vertical; }
textarea::placeholder { color: #59636e; }
textarea::selection { color: transparent; background: #b6d7ff; }
button { padding: 0.4rem 1rem; }
`;

// a multi-line field hides its value with transparent text; the page has no JavaScript, so it cannot mask characters
function renderField(entry: PageEntry): string {
    // "v." + the item token: one form carries every pending key, so each field names the item it belongs to
    const attrs = `name="${VALUE_FIELD_PREFIX}${escapeHtml(entry.token)}" autocomplete="off" spellcheck="false" aria-label="${escapeHtml(entry.key)} value"`;
    if (entry.multiline) {
        return `<textarea ${attrs} placeholder="Paste the multi-line value here. What you enter stays hidden on screen."></textarea>`;
    }
    return `<input type="password" ${attrs}>`;
}

function renderEntry(entry: PageEntry): string {
    const failed = entry.failed
        ? `<p class="failed">Could not save. Enter the value again.</p>`
        : "";

    return `<div class="item">
<p class="target"><span class="file">${escapeHtml(entry.file)}</span> · <span class="key">${escapeHtml(entry.key)}</span></p>
${failed}${renderField(entry)}
</div>`;
}

// every pending key sits in one form: a form per key would reload the page on each save and drop what was typed in the others
function renderForm(model: PageModel): string {
    const hint = model.entries.length > 1
        ? `<p class="hint">Fill in any of them. A field left empty stays on this page.</p>`
        : "";

    return `<form method="post" action="/submit" autocomplete="off">
<input type="hidden" name="t" value="${escapeHtml(model.pageToken)}">
${model.entries.map(renderEntry).join("\n")}
${hint}<button type="submit">Save</button>
</form>`;
}

// the model never holds a submitted value, so the page cannot show one again
export function renderPage(model: PageModel): string {
    const notice = model.notice ? `<p class="notice">${escapeHtml(model.notice)}</p>` : "";
    const body = model.entries.length > 0
        ? renderForm(model)
        : `<p>No keys are waiting for a value. You can close this tab.</p>`;

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Enter values · env-tweezers</title>
<style>${STYLE}</style>
</head>
<body>
<h1>Enter values</h1>
<p>Values entered here are written straight to the file and never pass through the AI. Existing values are not shown.</p>
${notice}
${body}
</body>
</html>`;
}
