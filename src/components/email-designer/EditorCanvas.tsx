"use client";

/**
 * The email editor's canvas: the real email, drawn in the browser by the same
 * renderer that sends it, and edited where it stands (the way Zoho CRM's
 * template editor works).
 *
 *   - Click a block to select it: an outline, a toolbar (move, duplicate,
 *     delete, drag) and a "+" to add a block below it. Its text fields become
 *     editable in place; a merge field is a chip that cannot be typed inside.
 *   - Rich-text fields get a format bar (bold, italic, underline, link, lists,
 *     insert field). Paste is always plain text.
 *   - Blocks dragged from the panel, or by their handle, drop between blocks.
 *
 * The frame is sandboxed WITHOUT allow-scripts: a template's custom HTML can
 * never run code here. allow-same-origin lets this component reach into the
 * document to wire the editing. Only the block that changed is redrawn, and
 * never the one being typed in (that would move the caret); it is redrawn
 * when the author leaves it.
 */

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  Bold,
  Copy,
  GripVertical,
  Italic,
  Link2,
  List,
  ListOrdered,
  Plus,
  RemoveFormatting,
  Trash2,
  Underline,
} from "lucide-react";
import type { EmailBlock, EmailDesignerBody } from "@/lib/email-designer/types";
import { renderBlockWrapped, renderEmailHtml, resolvedTheme, type RenderContext } from "@/lib/email-designer/render";
import { promptDialog } from "@/components/ui/ConfirmProvider";
import {
  CANVAS_CSS,
  PREVIEW_CSS,
  blockElOf,
  blockIdOf,
  chipMarkup,
  dropPoint,
  isHtmlField,
  isSingleLine,
  readField,
} from "./canvas-dom";

// ---------------------------------------------------------------------------
// Drag payload — set by whoever starts the drag (a palette tile or a block's
// handle), read by the frame's dragover/drop. dataTransfer cannot be read
// during dragover, hence a module-level slot.
// ---------------------------------------------------------------------------

export type DragPayload = { kind: "new"; type: string } | { kind: "move"; id: string };
let activeDrag: DragPayload | null = null;
export function startCanvasDrag(p: DragPayload) {
  activeDrag = p;
}
export function endCanvasDrag() {
  activeDrag = null;
}

export interface CanvasHandle {
  /** Put a merge-field chip at the caret. False when no canvas field has one. */
  insertToken(token: string, label: string): boolean;
  /** Leave the field being typed in (before an undo, so it redraws). */
  blur(): void;
}

type FocusField = { blockId: string; path: string; rich: boolean };

export interface EditorCanvasProps {
  body: EmailDesignerBody;
  ctx: RenderContext;
  chipLabel: (token: string) => string;
  device: "desktop" | "mobile";
  /** Sample-values preview: nothing is editable. */
  preview: boolean;
  selectedId: string | null;
  labelOf: (b: EmailBlock) => string;
  onSelect: (id: string | null, area?: "footer" | "masthead") => void;
  onField: (blockId: string, path: string, value: string) => void;
  onInsert: (type: string, beforeId: string | null) => void;
  onMove: (id: string, beforeId: string | null) => void;
  onStep: (id: string, dir: -1 | 1) => void;
  onDuplicate: (id: string) => void;
  onRemove: (id: string) => void;
  /** A key the canvas does not handle itself (undo / redo while not typing). */
  onHotkey: (e: KeyboardEvent) => void;
  /** The canvas took the caret — the Fields picker should insert here. */
  onCanvasFocus: () => void;
  /** The block picker the "+" opens. */
  renderInsertMenu: (onPick: (type: string) => void, onClose: () => void) => ReactNode;
  /** The "Insert field" control on the format bar. */
  renderFieldMenu: (onPick: (token: string, label: string) => void) => ReactNode;
}

export const EditorCanvas = forwardRef<CanvasHandle, EditorCanvasProps>(function EditorCanvas(props, ref) {
  const { body, ctx, chipLabel, device, preview, selectedId } = props;
  const frameRef = useRef<HTMLIFrameElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  const [height, setHeight] = useState(640);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [focusField, setFocusField] = useState<FocusField | null>(null);
  const [dropAt, setDropAt] = useState<{ beforeId: string | null; y: number } | null>(null);
  const [insertMenuFor, setInsertMenuFor] = useState<string | null>(null);
  const [blurTick, setBlurTick] = useState(0);
  const [, setLayoutTick] = useState(0);

  const docKeyRef = useRef("");
  const lastBlocks = useRef(new Map<string, string>());
  const savedRange = useRef<Range | null>(null);
  const pendingCaret = useRef<{ blockId: string; path: string; x: number; y: number } | null>(null);

  const rctx: RenderContext = useMemo(
    () => ({
      ...ctx,
      unsubscribeUrl: "#preview",
      blankUnresolved: false,
      editable: !preview,
      previewMarkers: !preview,
      chipLabel,
    }),
    [ctx, preview, chipLabel]
  );

  const blocks = body.blocks ?? [];
  // Anything that changes the page around the blocks forces a full redraw.
  const ctxId = useMemo(() => Math.random(), [rctx]);
  const docKey = JSON.stringify({
    ctxId,
    theme: body.theme ?? null,
    footer: body.footer ?? null,
    order: blocks.map((b) => `${b.id}:${b.type}`),
    logo: blocks.find((b) => b.type === "logo") ?? null,
  });

  const doc = () => frameRef.current?.contentDocument ?? null;

  const measure = useCallback(() => {
    const d = doc();
    if (!d?.documentElement) return;
    const h = Math.max(d.documentElement.scrollHeight, d.body?.scrollHeight ?? 0);
    setHeight((cur) => (Math.abs(cur - h) > 1 ? h : cur));
    setLayoutTick((t) => t + 1);
  }, []);

  /** Wire the editing listeners onto a freshly written document. */
  const wire = useCallback(
    (d: Document) => {
      const p = () => propsRef.current;
      const style = d.createElement("style");
      style.textContent = p().preview ? PREVIEW_CSS : CANVAS_CSS;
      d.head?.appendChild(style);

      d.addEventListener("load", measure, true); // images arriving change the height
      try {
        new ResizeObserver(() => measure()).observe(d.body);
      } catch {
        /* older engines: image load + edits still re-measure */
      }

      d.addEventListener(
        "click",
        (e) => {
          const t = e.target as Element | null;
          if (t?.closest?.("a")) e.preventDefault();
          if (p().preview || !t?.closest) return;
          if (t.closest("[data-eb-footer]")) return p().onSelect(null, "footer");
          if (t.closest("[data-eb-masthead]")) return p().onSelect(null, "masthead");
          const id = blockIdOf(blockElOf(t));
          if (!id) return p().onSelect(null);
          if (id !== p().selectedId) {
            const field = t.closest("[data-eb-field]");
            pendingCaret.current = field
              ? { blockId: id, path: field.getAttribute("data-eb-field") ?? "", x: e.clientX, y: e.clientY }
              : null;
            p().onSelect(id);
          }
        },
        true
      );

      d.addEventListener("mousemove", (e) => {
        if (p().preview) return;
        const t = e.target as Element | null;
        const el = t?.closest?.("[data-eb-block],[data-eb-footer],[data-eb-masthead]") ?? null;
        const id = !el ? null : el.hasAttribute("data-eb-footer") ? "footer" : el.hasAttribute("data-eb-masthead") ? "masthead" : blockIdOf(el);
        setHoverId((cur) => (cur === id ? cur : id));
      });
      d.documentElement.addEventListener("mouseleave", () => setHoverId(null));

      d.addEventListener("input", (e) => {
        const field = (e.target as Element | null)?.closest?.("[data-eb-field]");
        const bel = blockElOf(field ?? null);
        const id = blockIdOf(bel);
        if (!field || !bel || !id) return;
        const path = field.getAttribute("data-eb-field") ?? "";
        const type = bel.getAttribute("data-eb-block") ?? "";
        p().onField(id, path, readField(field, isHtmlField(type, path)));
        measure();
      });

      d.addEventListener("keydown", (e) => {
        const field = (e.target as Element | null)?.closest?.("[data-eb-field]");
        if (field) {
          const bel = blockElOf(field);
          const type = bel?.getAttribute("data-eb-block") ?? "";
          const path = field.getAttribute("data-eb-field") ?? "";
          if (e.key === "Enter" && isSingleLine(type, path)) e.preventDefault();
          if (e.key === "Escape") (field as HTMLElement).blur();
          return;
        }
        const sel = p().selectedId;
        if (e.key === "Delete" && sel) {
          e.preventDefault();
          p().onRemove(sel);
          return;
        }
        p().onHotkey(e);
      });

      d.addEventListener("paste", (e) => {
        const field = (e.target as Element | null)?.closest?.("[data-eb-field]");
        if (!field) return;
        e.preventDefault();
        const text = e.clipboardData?.getData("text/plain") ?? "";
        d.execCommand("insertText", false, text);
      });

      d.addEventListener("focusin", (e) => {
        const field = (e.target as Element | null)?.closest?.("[data-eb-field]");
        const bel = blockElOf(field ?? null);
        const id = blockIdOf(bel);
        if (!field || !id) return;
        const path = field.getAttribute("data-eb-field") ?? "";
        setFocusField({ blockId: id, path, rich: isHtmlField(bel?.getAttribute("data-eb-block") ?? "", path) });
        p().onCanvasFocus();
      });
      d.addEventListener("focusout", () => {
        // Redraw the block that was being typed in, now that the caret has left.
        setTimeout(() => {
          const still = (d.activeElement as Element | null)?.closest?.("[data-eb-field]");
          if (!still) {
            setFocusField(null);
            setBlurTick((t) => t + 1);
          }
        }, 0);
      });

      d.addEventListener("selectionchange", () => {
        const s = d.getSelection();
        if (!s || !s.rangeCount) return;
        const r = s.getRangeAt(0);
        const host = (r.startContainer.nodeType === 1 ? (r.startContainer as Element) : r.startContainer.parentElement)?.closest(
          "[data-eb-field]"
        );
        if (host) savedRange.current = r.cloneRange();
      });

      d.addEventListener("dragover", (e) => {
        if (!activeDrag || p().preview) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = activeDrag.kind === "new" ? "copy" : "move";
        const pt = dropPoint(d, e.clientY);
        setDropAt((cur) => (cur && pt && cur.beforeId === pt.beforeId && cur.y === pt.y ? cur : pt));
      });
      d.addEventListener("dragleave", (e) => {
        if (!e.relatedTarget) setDropAt(null);
      });
      d.addEventListener("drop", (e) => {
        if (!activeDrag) return;
        e.preventDefault();
        const pt = dropPoint(d, e.clientY);
        const drag = activeDrag;
        activeDrag = null;
        setDropAt(null);
        if (!pt) return;
        if (drag.kind === "new") p().onInsert(drag.type, pt.beforeId);
        else p().onMove(drag.id, pt.beforeId);
      });
    },
    [measure]
  );

  /** The block holding the caret — never redrawn while it is being typed in. */
  const typingBlock = (d: Document): string | null => {
    const a = d.activeElement as Element | null;
    if (!a?.closest?.("[data-eb-field]")) return null;
    return blockIdOf(blockElOf(a));
  };

  // Draw: the whole document when the page around the blocks changed, else
  // only the blocks whose HTML changed.
  useLayoutEffect(() => {
    const d = doc();
    if (!d) return;
    const theme = resolvedTheme(body, rctx);
    const fresh = new Map<string, string>();
    for (const b of blocks) if (b.type !== "logo") fresh.set(b.id, renderBlockWrapped(b, theme, rctx));

    const full = () => {
      d.open();
      d.write(renderEmailHtml(body, rctx));
      d.close();
      wire(d);
      lastBlocks.current = fresh;
      docKeyRef.current = docKey;
    };

    if (docKeyRef.current !== docKey || !d.body) {
      full();
    } else {
      const typing = typingBlock(d);
      for (const [id, html] of fresh) {
        if (lastBlocks.current.get(id) === html || id === typing) continue;
        const el = d.getElementById(`eb-${id}`);
        if (!el) {
          full();
          break;
        }
        el.outerHTML = html;
        lastBlocks.current.set(id, html);
      }
    }

    // Only the selected block's fields are editable.
    d.querySelectorAll("[data-eb-field][contenteditable]").forEach((el) => {
      if (!selectedId || !el.closest(`#eb-${CSS.escape(selectedId)}`)) el.removeAttribute("contenteditable");
    });
    if (!preview && selectedId) {
      d.getElementById(`eb-${selectedId}`)
        ?.querySelectorAll("[data-eb-field]")
        .forEach((el) => {
          el.setAttribute("contenteditable", "true");
          el.setAttribute("spellcheck", "true");
        });
    }

    // A click that selected a block lands the caret where it was clicked.
    const pc = pendingCaret.current;
    if (pc && pc.blockId === selectedId) {
      pendingCaret.current = null;
      const field = d
        .getElementById(`eb-${pc.blockId}`)
        ?.querySelector<HTMLElement>(`[data-eb-field="${CSS.escape(pc.path)}"]`);
      if (field) {
        field.focus();
        const r = (d as any).caretRangeFromPoint?.(pc.x, pc.y) as Range | null;
        if (r && field.contains(r.startContainer)) {
          const s = d.getSelection();
          s?.removeAllRanges();
          s?.addRange(r);
        }
      }
    }
    measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docKey, body, rctx, selectedId, blurTick, preview]);

  useEffect(() => {
    measure();
  }, [device, measure]);

  useEffect(() => {
    const onResize = () => measure();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [measure]);

  useEffect(() => {
    setInsertMenuFor(null);
  }, [selectedId]);

  useImperativeHandle(
    ref,
    () => ({
      insertToken(token: string, label: string) {
        const d = doc();
        const r = savedRange.current;
        if (!d || !r) return false;
        const host = (r.startContainer.nodeType === 1 ? (r.startContainer as Element) : r.startContainer.parentElement)?.closest(
          "[data-eb-field]"
        ) as HTMLElement | null;
        if (!host || !host.isConnected || host.getAttribute("contenteditable") !== "true") return false;
        host.focus();
        const s = d.getSelection();
        s?.removeAllRanges();
        s?.addRange(r);
        d.execCommand("insertHTML", false, `${chipMarkup(token, label)}&nbsp;`);
        return true;
      },
      blur() {
        const d = doc();
        (d?.activeElement as HTMLElement | null)?.blur?.();
      },
    }),
    []
  );

  // ---- format bar ---------------------------------------------------------

  const exec = (cmd: string, arg?: string) => {
    const d = doc();
    if (!d) return;
    const r = savedRange.current;
    if (r) {
      const s = d.getSelection();
      s?.removeAllRanges();
      s?.addRange(r);
    }
    d.execCommand(cmd, false, arg);
  };
  async function addLink() {
    const d = doc();
    const r = savedRange.current?.cloneRange() ?? null;
    const url = await promptDialog({
      title: "Add a link",
      label: "Link address",
      placeholder: "https://… or {{link.risk_profile}}",
      confirmLabel: "Add link",
    });
    if (!url || !d) return;
    const host = (r?.startContainer.nodeType === 1 ? (r.startContainer as Element) : r?.startContainer.parentElement)?.closest(
      "[data-eb-field]"
    ) as HTMLElement | null;
    host?.focus();
    if (r) {
      const s = d.getSelection();
      s?.removeAllRanges();
      s?.addRange(r);
      if (r.collapsed) {
        d.execCommand("insertHTML", false, `<a href="${url.replace(/"/g, "&quot;")}">${url.replace(/</g, "&lt;")}</a>`);
        return;
      }
    }
    d.execCommand("createLink", false, url);
  }

  // ---- overlays -----------------------------------------------------------

  const d = doc();
  const rectOf = (id: string | null): DOMRect | null => {
    if (!d || !id) return null;
    const el =
      id === "footer"
        ? d.querySelector("[data-eb-footer]")
        : id === "masthead"
          ? d.querySelector("[data-eb-masthead]")
          : d.getElementById(`eb-${id}`);
    return el?.getBoundingClientRect() ?? null;
  };
  const byId = (id: string | null) => (id ? blocks.find((b) => b.id === id) ?? null : null);
  const selRect = preview ? null : rectOf(selectedId);
  const selBlock = byId(selectedId);
  const hoverRect = preview || !hoverId || hoverId === selectedId ? null : rectOf(hoverId);
  const hoverBlock = byId(hoverId);
  const hoverLabel = hoverId === "footer" ? "Footer — set in Style" : hoverId === "masthead" ? "Logo — set in Style" : hoverBlock ? props.labelOf(hoverBlock) : "";
  const isBodyBlock = selBlock && selBlock.type !== "logo";
  const nextIdAfterSelected = (() => {
    if (!selectedId) return null;
    const i = blocks.findIndex((b) => b.id === selectedId);
    return i >= 0 && i + 1 < blocks.length ? blocks[i + 1].id : null;
  })();

  const frameWidth = device === "mobile" ? 390 : undefined;
  // The selected block's label and tools sit in the grey either side of the
  // email when there is room, so they never cover the block above; on a
  // narrow canvas (phone view) they sit above the block instead.
  // Measured against the canvas pane, not the frame: the phone view's frame
  // is narrow but has grey either side of it.
  const wrap = wrapRef.current;
  const pane = wrap?.parentElement;
  const padLeft = wrap && pane ? wrap.getBoundingClientRect().left - pane.getBoundingClientRect().left : 0;
  const padRight = wrap && pane ? pane.getBoundingClientRect().right - wrap.getBoundingClientRect().right : 0;
  const canvasW = d?.documentElement.clientWidth ?? 0;
  const toolsAside = !!selRect && selRect.left + padLeft >= 132 && canvasW - selRect.right + padRight >= 52;

  return (
    <div ref={wrapRef} className="relative mx-auto" style={{ width: frameWidth ?? "100%", maxWidth: device === "mobile" ? 390 : 960 }}>
      {/* Format bar — only while a rich-text field holds the caret. */}
      {!preview && focusField && (
        <div className="sticky top-2 z-20 flex h-0 items-start justify-center pointer-events-none">
          <div
            className="pointer-events-auto -translate-y-1 inline-flex items-center gap-0.5 rounded-xl border border-border bg-card shadow-lg px-1 py-1"
            onMouseDown={(e) => e.preventDefault()}
          >
            {focusField.rich && (
              <>
                <FmtButton label="Bold" onClick={() => exec("bold")}><Bold className="size-4" /></FmtButton>
                <FmtButton label="Italic" onClick={() => exec("italic")}><Italic className="size-4" /></FmtButton>
                <FmtButton label="Underline" onClick={() => exec("underline")}><Underline className="size-4" /></FmtButton>
                <FmtButton label="Link" onClick={addLink}><Link2 className="size-4" /></FmtButton>
                <FmtButton label="Bulleted list" onClick={() => exec("insertUnorderedList")}><List className="size-4" /></FmtButton>
                <FmtButton label="Numbered list" onClick={() => exec("insertOrderedList")}><ListOrdered className="size-4" /></FmtButton>
                <FmtButton label="Clear formatting" onClick={() => exec("removeFormat")}><RemoveFormatting className="size-4" /></FmtButton>
                <span className="mx-1 h-5 w-px bg-border" />
              </>
            )}
            {props.renderFieldMenu((token, label) => {
              const d2 = doc();
              const r = savedRange.current;
              if (!d2 || !r) return;
              const host = (r.startContainer.nodeType === 1 ? (r.startContainer as Element) : r.startContainer.parentElement)?.closest(
                "[data-eb-field]"
              ) as HTMLElement | null;
              host?.focus();
              const s = d2.getSelection();
              s?.removeAllRanges();
              s?.addRange(r);
              d2.execCommand("insertHTML", false, `${chipMarkup(token, label)}&nbsp;`);
            })}
          </div>
        </div>
      )}

      <iframe
        ref={frameRef}
        title={preview ? "Email preview" : "Email editor"}
        sandbox="allow-same-origin"
        className="block w-full bg-transparent"
        style={{ border: 0, height }}
      />

      {/* Hover outline */}
      {hoverRect && (
        <div
          className="pointer-events-none absolute rounded-md border border-dashed border-primary/60"
          style={{ top: hoverRect.top - 3, left: hoverRect.left - 3, width: hoverRect.width + 6, height: hoverRect.height + 6 }}
        >
          <span className="absolute -top-2.5 left-2 rounded bg-primary/90 px-1.5 text-2xs font-medium leading-5 text-primary-foreground">
            {hoverLabel}
          </span>
        </div>
      )}

      {/* Selected block: outline, toolbar, add-below */}
      {selRect && selBlock && (
        <>
          <div
            className="pointer-events-none absolute rounded-md border-2 border-primary"
            style={{ top: selRect.top - 4, left: selRect.left - 4, width: selRect.width + 8, height: selRect.height + 8 }}
          />
          <div
            className={`absolute z-10 flex pointer-events-none ${toolsAside ? "items-start justify-between" : "items-center justify-between gap-2"}`}
            style={
              toolsAside
                ? { top: selRect.top - 4, left: selRect.left - 124, width: selRect.width + 172 }
                : { top: Math.max(selRect.top - 36, 0), left: selRect.left - 4, width: selRect.width + 8 }
            }
          >
            <span className={toolsAside ? "flex w-28 shrink-0 justify-end" : "contents"}>
            <span
              draggable={!!isBodyBlock}
              onDragStart={(e) => {
                if (!isBodyBlock) return;
                startCanvasDrag({ kind: "move", id: selBlock.id });
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", selBlock.type);
              }}
              onDragEnd={() => {
                endCanvasDrag();
                setDropAt(null);
              }}
              className={`pointer-events-auto inline-flex items-center gap-1 rounded-md bg-primary px-1.5 text-2xs font-semibold leading-6 text-primary-foreground shadow-sm ${toolsAside ? "max-w-28 truncate" : ""} ${isBodyBlock ? "cursor-grab active:cursor-grabbing" : ""}`}
              title={isBodyBlock ? "Drag to move" : undefined}
            >
              {isBodyBlock && <GripVertical className="size-3.5" />}
              {props.labelOf(selBlock)}
            </span>
            </span>
            {isBodyBlock && (
              <span
                className={`pointer-events-auto inline-flex gap-0.5 rounded-md border border-border bg-card shadow-sm ${toolsAside ? "flex-col items-center py-0.5" : "items-center px-0.5"}`}
              >
                <ToolButton label="Move up" onClick={() => props.onStep(selBlock.id, -1)}><ArrowUp className="size-3.5" /></ToolButton>
                <ToolButton label="Move down" onClick={() => props.onStep(selBlock.id, 1)}><ArrowDown className="size-3.5" /></ToolButton>
                <ToolButton label="Duplicate" onClick={() => props.onDuplicate(selBlock.id)}><Copy className="size-3.5" /></ToolButton>
                <ToolButton label="Delete" danger onClick={() => props.onRemove(selBlock.id)}><Trash2 className="size-3.5" /></ToolButton>
              </span>
            )}
          </div>
          {isBodyBlock && (
            <div className="absolute z-10" style={{ top: selRect.bottom - 10, left: selRect.left + selRect.width / 2 - 14 }}>
              <button
                type="button"
                title="Add a block below"
                aria-label="Add a block below"
                onClick={() => setInsertMenuFor((cur) => (cur === selBlock.id ? null : selBlock.id))}
                className="grid size-7 place-items-center rounded-full bg-primary text-primary-foreground shadow-md hover:bg-primary/90"
              >
                <Plus className="size-4" />
              </button>
              {insertMenuFor === selBlock.id && (
                <div className="absolute left-1/2 top-9 -translate-x-1/2">
                  {props.renderInsertMenu(
                    (type) => {
                      setInsertMenuFor(null);
                      props.onInsert(type, nextIdAfterSelected);
                    },
                    () => setInsertMenuFor(null)
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Where a dragged block will land */}
      {dropAt && (
        <div className="pointer-events-none absolute left-6 right-6 z-10" style={{ top: dropAt.y - 2 }}>
          <div className="h-1 rounded-full bg-primary shadow" />
        </div>
      )}
    </div>
  );
});

function FmtButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="grid size-8 place-items-center rounded-lg text-foreground/80 hover:bg-secondary hover:text-foreground"
    >
      {children}
    </button>
  );
}

function ToolButton({
  label,
  onClick,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={`grid size-7 place-items-center rounded ${danger ? "text-destructive hover:bg-destructive/10" : "text-foreground/75 hover:bg-secondary hover:text-foreground"}`}
    >
      {children}
    </button>
  );
}
