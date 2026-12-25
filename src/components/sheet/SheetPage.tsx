"use client";

/**
 * Around a list page's filters and list. In Sheet view it covers the menu, the
 * top bar and the page's header, so the sheet gets the whole window with its
 * filters and view switch still at hand. In every other view it is a plain div.
 */
import { createContext, useContext, useState } from "react";
import css from "./SheetGrid.module.css";

const FullPage = createContext<{ full: boolean; setFull: (v: boolean) => void }>({ full: false, setFull: () => {} });
export const useFullPage = () => useContext(FullPage);

/** The sheet with its pager: takes the room the filters leave. */
export function SheetFill({ children }: { children: React.ReactNode }) {
  return <div className={css.fill}>{children}</div>;
}

/** Shown beside the list, but not on the full page. */
export function SheetExtra({ children }: { children: React.ReactNode }) {
  return <div className={css.extra}>{children}</div>;
}

export function SheetPage({ sheet, children }: { sheet: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(true);
  // Leaving the sheet forgets "Exit full page": it opens full the next time.
  const [was, setWas] = useState(sheet);
  if (was !== sheet) { setWas(sheet); setOpen(true); }
  const full = sheet && open;
  return (
    <FullPage.Provider value={{ full, setFull: setOpen }}>
      <div className={`space-y-6 ${css.page}`} data-full={full ? "" : undefined}>{children}</div>
    </FullPage.Provider>
  );
}
