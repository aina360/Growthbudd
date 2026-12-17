/**
 * For the client login's NSE APIs: the signed-in client, the member they
 * act for, and whether they may place orders for that member (themself, or
 * the head for a minor — the same rule as goals).
 */
import { NextResponse } from "next/server";
import { mayEditFor } from "./core";
import { readClientSession, type ClientSession } from "./session";

export async function clientForNse(): Promise<{ s: ClientSession } | { res: NextResponse }> {
  const s = await readClientSession();
  if (!s) return { res: NextResponse.json({ error: "Please sign in again." }, { status: 401 }) };
  const self = s.members.find((m) => m.id === s.investorId);
  if (!mayEditFor(s.investorId, s.viewing, self)) {
    return { res: NextResponse.json({ error: "Only they can place orders for themself." }, { status: 403 }) };
  }
  return { s };
}
