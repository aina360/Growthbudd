/**
 * The right state for a failed load on the client screens: no access (403)
 * says so instead of a raw "forbidden: …" line with a Retry that can never
 * work; a record that is gone (404) says that; no signal offers Retry.
 */

import React from "react";
import { ApiError } from "../../api/client";
import { EmptyState, ErrorState, NetworkErrorState, PermissionDeniedState } from "../../components/states";

export function loadErrorKind(error: unknown): "denied" | "missing" | "network" | "other" {
  if (error instanceof ApiError) {
    if (error.kind !== "http") return "network";
    if (error.status === 403) return "denied";
    if (error.status === 404) return "missing";
  }
  return "other";
}

export function LoadError({ error, onRetry, what = "record" }: { error: unknown; onRetry?: () => void; what?: string }) {
  switch (loadErrorKind(error)) {
    case "denied": return <PermissionDeniedState />;
    case "missing": return <EmptyState icon="slash" title={`This ${what} isn't available`} message="It may have been deleted, merged or moved out of your book." />;
    case "network": return <NetworkErrorState onRetry={onRetry} />;
    default: return <ErrorState message={error instanceof Error && error.message ? error.message : undefined} onRetry={onRetry} />;
  }
}
