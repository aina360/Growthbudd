"use client";

import { createContext, useContext } from "react";

/** A few of the firm's feature flags, handed to client forms by the dashboard layout. */
const FirmFlagsContext = createContext<Record<string, boolean>>({});

export function FirmFlagsProvider({ flags, children }: { flags: Record<string, boolean>; children: React.ReactNode }) {
  return <FirmFlagsContext.Provider value={flags}>{children}</FirmFlagsContext.Provider>;
}

export const useFirmFlags = () => useContext(FirmFlagsContext);

export function useFirmFlag(key: string): boolean {
  return useContext(FirmFlagsContext)[key] === true;
}
