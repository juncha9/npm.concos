/** Where the console serves DOCUMENT_CSS, under the one path a proposal page may load from. */
export const DOCUMENT_STYLES = "/proposals/document.css";

/**
 * A page written without styles of its own gets the console's document look: the page as it is,
 * behind a link to the style sheet the console serves. Any other page is null. Styles in or on a
 * picture (`<img style="width:100%">`, a chart's SVG) say nothing about the text around it.
 */
export function withDocumentStyles(html: string): string | null {
    const text = html
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/<svg\b[\s\S]*?<\/svg\s*>/gi, "")
        .replace(/<(?:img|video)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, "");
    if(/<style\b|\bstyle\s*=|<link\b[^>]*\bstylesheet\b/i.test(text) == true) {
        return null;
    }
    const body = html.replace(/^\uFEFF?\s*<!doctype[^>]*>/i, "");
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${DOCUMENT_STYLES}">\n${body}`;
}

/**
 * The look of a page that brings no styles of its own: one readable column, with the
 * console's typeface and colors. Always light, as every proposal page is shown on white.
 */
export const DOCUMENT_CSS = `
:root{
  color-scheme:light;
  --ink:oklch(.2103 .0059 285.89);--muted:oklch(.46 .012 260);--border:oklch(90% .004 286.32);--separator:oklch(92% .004 286.32);
  --wash:oklch(.9702 0 0);--accent:oklch(.555 .215 268);
}
*{box-sizing:border-box}
body{max-width:760px;margin:0 auto;padding:36px 32px 56px;background:#fff;color:var(--ink);
  font:400 15px/1.75 "Pretendard Variable",Pretendard,system-ui,-apple-system,"Segoe UI","Malgun Gothic",sans-serif;
  word-break:keep-all;overflow-wrap:anywhere}
h1,h2,h3,h4{margin:36px 0 10px;font-weight:650;line-height:1.5;text-wrap:balance}
h1{font-size:22px;font-weight:700;line-height:1.4;letter-spacing:-.01em}
h2{font-size:18px}
h3{font-size:16px}
h4{font-size:15px}
body>:first-child,body>link+*,section>:first-child,article>:first-child,main>:first-child{margin-top:0}
p,ul,ol,dl,blockquote,pre,table,figure{margin:0 0 16px}
ul,ol{padding-left:22px}
li{margin:4px 0}
li::marker{color:var(--muted)}
dt{font-weight:600}
dd{margin:0 0 10px}
a{color:var(--accent);text-underline-offset:3px}
strong,b{font-weight:600}
small{font-size:13px;color:var(--muted)}
hr{margin:32px 0;border:0;border-top:1px solid var(--separator)}
blockquote{padding:2px 0 2px 16px;border-left:3px solid var(--border);color:var(--muted)}
code,kbd,samp{padding:.1em .35em;border-radius:4px;background:color-mix(in oklab,var(--ink) 7%,transparent);font:.88em ui-monospace,Consolas,"Cascadia Mono",monospace}
pre{padding:14px 16px;border-radius:12px;background:var(--wash);overflow-x:auto;line-height:1.6}
pre code{padding:0;background:none;font-size:13px;white-space:pre}
table{width:100%;border-collapse:collapse;font-size:14px;line-height:1.55}
th{padding:8px 16px 8px 0;text-align:left;font-size:13px;font-weight:600;color:var(--muted);border-bottom:1px solid var(--border)}
td{padding:10px 16px 10px 0;border-bottom:1px solid var(--separator);vertical-align:top;font-variant-numeric:tabular-nums}
caption{padding-bottom:8px;text-align:left;font-size:13px;color:var(--muted)}
figure{padding:20px;border-radius:12px;background:var(--wash)}
figcaption{margin-top:12px;font-size:13px;color:var(--muted)}
img,svg,video{max-width:100%;height:auto}
figure>img,figure>svg{display:block;margin:0 auto}
svg text{font-family:inherit}
@media (max-width:600px){body{padding:28px 20px 40px}}
`;
