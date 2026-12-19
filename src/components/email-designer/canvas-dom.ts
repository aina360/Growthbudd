/**
 * DOM helpers for the email editor canvas (EditorCanvas.tsx).
 *
 * The canvas is the real email, drawn by `renderEmailHtml` with `editable`
 * set: every text field carries `data-eb-field="<path>"`, and a merge field is
 * a chip (`<span class="eb-mf" data-token="investor.name">`). These helpers
 * turn what the author typed back into template text, and find where a
 * dragged block lands.
 */

/** Fields typed as rich text (bold, links, lists). Everything else is plain. */
export function isHtmlField(blockType: string, path: string): boolean {
  if (blockType === "text") return path === "html";
  if (blockType === "columns") return /\.text$/.test(path);
  return false;
}

/** Plain fields are one line: Enter does nothing there. */
export function isSingleLine(blockType: string, path: string): boolean {
  return !isHtmlField(blockType, path);
}

const DROP_TAGS = new Set(["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "LINK", "META", "TEMPLATE"]);
const SAFE_HREF = /^(https?:|mailto:|tel:|#|\{\{|\/)/i;

/**
 * What the author typed into a field, as the template stores it: chips back
 * to `{{token}}`, editor-only attributes gone. Rich text keeps its markup —
 * including the styles a starter template carries — and loses only what can
 * run (scripts, `on…` handlers, `javascript:` links).
 */
export function readField(el: Element, rich: boolean): string {
  const clone = el.cloneNode(true) as Element;
  const doc = el.ownerDocument;
  clone.querySelectorAll(".eb-mf").forEach((chip) => {
    const token = chip.getAttribute("data-token") ?? "";
    chip.replaceWith(doc.createTextNode(token ? `{{${token}}}` : ""));
  });
  if (!rich) {
    return (clone.textContent ?? "").replace(/ /g, " ").replace(/\s*\n\s*/g, " ");
  }
  clean(clone);
  let html = (clone as HTMLElement).innerHTML;
  // A contentEditable keeps a lone <br> so an emptied line has height.
  html = html.replace(/(<br\s*\/?>)+$/i, "");
  return html.trim() === "<br>" ? "" : html;
}

function clean(root: Element) {
  const walk = (node: Element) => {
    for (const child of Array.from(node.children)) {
      if (DROP_TAGS.has(child.tagName)) {
        child.remove();
        continue;
      }
      for (const attr of Array.from(child.attributes)) {
        const n = attr.name.toLowerCase();
        if (
          n.startsWith("on") ||
          n === "contenteditable" ||
          n === "spellcheck" ||
          n.startsWith("data-eb-") ||
          (n === "href" && !SAFE_HREF.test(attr.value.trim()))
        ) {
          child.removeAttribute(attr.name);
        }
      }
      walk(child);
    }
  };
  walk(root);
}

/** The chip a merge field is drawn as — same markup as the renderer's. */
export function chipMarkup(token: string, label: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return `<span class="eb-mf" contenteditable="false" data-token="${esc(token)}">${esc(label)}</span>`;
}

/** The block a node sits in: its `eb-<id>` wrapper (the masthead counts as the logo). */
export function blockElOf(node: Node | null): HTMLElement | null {
  let el: Node | null = node;
  while (el && el.nodeType !== 1) el = el.parentNode;
  return ((el as Element | null)?.closest?.("[data-eb-block]") as HTMLElement | null) ?? null;
}

export function blockIdOf(el: Element | null): string | null {
  const id = el?.id ?? "";
  return id.startsWith("eb-") ? id.slice(3) : null;
}

/**
 * Where a block dragged to `clientY` lands: before the first body block whose
 * middle is below the pointer, else at the end. The masthead (logo) is not in
 * the flow and is skipped.
 */
export function dropPoint(doc: Document, clientY: number): { beforeId: string | null; y: number } | null {
  const els = Array.from(doc.querySelectorAll<HTMLElement>("div[data-eb-block]"));
  if (!els.length) return { beforeId: null, y: 0 };
  for (const el of els) {
    const r = el.getBoundingClientRect();
    if (clientY < r.top + r.height / 2) return { beforeId: blockIdOf(el), y: r.top };
  }
  const last = els[els.length - 1].getBoundingClientRect();
  return { beforeId: null, y: last.bottom };
}

/** Styles the canvas adds to the email: chips, placeholders, cursors. */
export const CANVAS_CSS = `
html{scrollbar-width:none;-ms-overflow-style:none;}
::-webkit-scrollbar{width:0;height:0;display:none;}
body{overflow:hidden;}
[data-eb-block]{cursor:pointer;}
[data-eb-field][contenteditable="true"]{cursor:text;outline:none;}
[data-eb-field]:empty::before{content:attr(data-eb-placeholder);color:#9aa3af;font-style:italic;font-weight:400;}
.eb-mf{display:inline-block;padding:0 7px;margin:0 1px;border-radius:999px;background:#e0f2fe;color:#075985;font-size:.86em;font-weight:600;font-style:normal;line-height:1.55;white-space:nowrap;vertical-align:baseline;text-transform:none;letter-spacing:0;cursor:default;user-select:all;}
a .eb-mf{background:rgba(255,255,255,.22);color:inherit;}
[data-eb-footer],[data-eb-masthead]{cursor:pointer;}
`;

/** Read-only preview: links do nothing, no scrollbar. */
export const PREVIEW_CSS = `
html{scrollbar-width:none;-ms-overflow-style:none;}
::-webkit-scrollbar{width:0;height:0;display:none;}
body{overflow:hidden;}
`;

/** Set a value at a dotted path ("rows.0.label") without mutating the original. */
export function setAtPath<T extends Record<string, any>>(obj: T, path: string, value: unknown): T {
  const [head, ...rest] = path.split(".");
  const key: string | number = /^\d+$/.test(head) ? Number(head) : head;
  const base: any = Array.isArray(obj) ? [...obj] : { ...obj };
  base[key] = rest.length ? setAtPath(base[key] ?? (/^\d+$/.test(rest[0]) ? [] : {}), rest.join("."), value) : value;
  return base;
}
