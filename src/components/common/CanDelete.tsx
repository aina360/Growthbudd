"use client";

/**
 * Whether the signed-in person may delete records ("Delete records",
 * lib/auth/record-delete.ts), handed to every screen by the dashboard layout so
 * a delete control is not offered to someone the server would refuse.
 * True outside the provider (Aina Admin, public pages): the server decides.
 */

import { createContext, useContext } from "react";

const CanDeleteContext = createContext(true);

export function CanDeleteProvider({ allowed, children }: { allowed: boolean; children: React.ReactNode }) {
  return <CanDeleteContext.Provider value={allowed}>{children}</CanDeleteContext.Provider>;
}

export function useCanDelete(): boolean {
  return useContext(CanDeleteContext);
}
