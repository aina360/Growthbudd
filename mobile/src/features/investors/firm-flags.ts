/**
 * A firm feature flag, read where no hook can run (a form spec's visibleIf /
 * validate / label). `/api/me` is loaded at sign-in and kept in the query cache,
 * so this reads that copy — the same `license.featureFlags` the web layout
 * hands its forms (FirmFlagsProvider). Screens should prefer
 * `useMe().data?.license?.featureFlags`.
 */

import { queryClient } from "../../api/queryClient";
import { ME_KEY, type Me } from "../../api/me";
import { NOMINEE_IDENTITY_FLAG } from "./client-form";

export function firmFlag(key: string): boolean {
  return queryClient.getQueryData<Me>(ME_KEY)?.license?.featureFlags?.[key] === true;
}

/** The nominee form asks for Identity Type + Identity Number, no Aadhaar (per firm). */
export const nomineeIdentityLayout = () => firmFlag(NOMINEE_IDENTITY_FLAG);
