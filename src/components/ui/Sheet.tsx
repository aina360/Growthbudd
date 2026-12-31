"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export const Sheet = DialogPrimitive.Root;
export const SheetTrigger = DialogPrimitive.Trigger;
export const SheetClose = DialogPrimitive.Close;

export function SheetContent({ side = "right", className, children, onInteractOutside, onEscapeKeyDown, ...props }: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { side?: "left" | "right" | "bottom" }) {
  // As in DialogContent: a Select's menu is on <body>, and picking from it must
  // not read as a click outside the panel.
  const guardedInteractOutside: typeof onInteractOutside = (e) => {
    const target = e.target as Element | null;
    if (target?.closest?.("[data-floating-popup]")) { e.preventDefault(); return; }
    onInteractOutside?.(e);
  };
  // Escape closes an open dropdown first, not the whole window.
  const guardedEscape: typeof onEscapeKeyDown = (e) => {
    if (document.querySelector("[data-floating-popup]")) { e.preventDefault(); return; }
    onEscapeKeyDown?.(e);
  };
  const position = side === "left" ? "inset-y-0 left-0 h-full w-[min(90vw,28rem)]" : side === "bottom" ? "inset-x-0 bottom-0 max-h-[85vh] w-full rounded-t-lg" : "inset-y-0 right-0 h-full w-[min(90vw,28rem)]";
  return <DialogPrimitive.Portal><DialogPrimitive.Overlay className="fixed inset-0 z-[90] bg-foreground/35 backdrop-blur-[1px]" /><DialogPrimitive.Content className={cn("fixed z-[91] overflow-y-auto border bg-popover p-5 text-popover-foreground shadow-xl", position, className)} onInteractOutside={guardedInteractOutside} onEscapeKeyDown={guardedEscape} {...props}>{children}<DialogPrimitive.Close className="btn-icon absolute right-3 top-3 size-8" aria-label="Close panel"><X className="size-4" /></DialogPrimitive.Close></DialogPrimitive.Content></DialogPrimitive.Portal>;
}

export const SheetTitle = DialogPrimitive.Title;
export const SheetDescription = DialogPrimitive.Description;
