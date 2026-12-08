/**
 * A minor filed under the guardian's PAN (`MINOR:<guardian PAN>:<NAME>`) gets their own once
 * they are 18. Plain module: the edit form and the API share it.
 */
import { majorityDate } from "@/lib/investors/client-types";
import { indiaToday } from "@/lib/dashboards/system/period";

/** 18 or older today in India. No date of birth on file = cannot be said, so no. */
export function isGrownUp(dob: string | null | undefined, today: string = indiaToday()): boolean {
  const turns18 = majorityDate(dob);
  return !!turns18 && turns18 <= today;
}

/** The PAN typed is the guardian's (from the stored key or the guardian details), not the client's. */
export function isGuardiansPan(
  pan: string,
  stored: string | null | undefined,
  typeDetails: { guardian?: { pan?: string | null } | null } | null | undefined,
): boolean {
  const fromKey = /^MINOR:([A-Z]{5}[0-9]{4}[A-Z]):.+$/.exec((stored ?? "").trim().toUpperCase())?.[1];
  const fromDetails = (typeDetails?.guardian?.pan ?? "").trim().toUpperCase();
  return pan === fromKey || pan === fromDetails;
}
