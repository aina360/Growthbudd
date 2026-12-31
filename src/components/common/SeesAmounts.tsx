"use client";

/**
 * Whether the signed-in person sees clients' investment amounts (lib/auth/money-access.ts), handed
 * to every screen by the dashboard layout, so a filter on AUM is not offered to someone the server
 * would refuse. True outside the provider (Aina Admin, public pages): the server decides.
 */

import { createContext, useContext } from "react";

const SeesAmountsContext = createContext(true);

export function SeesAmountsProvider({ allowed, children }: { allowed: boolean; children: React.ReactNode }) {
  return <SeesAmountsContext.Provider value={allowed}>{children}</SeesAmountsContext.Provider>;
}

export function useSeesAmounts(): boolean {
  return useContext(SeesAmountsContext);
}
