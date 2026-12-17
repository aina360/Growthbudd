/**
 * For a client-login API: the signed-in client and the member they are
 * acting for, with a check that they may change that member's records.
 */
import { NextResponse } from "next/server";
import { mayEditFor } from "./core";
import { readClientSession, type ClientSession } from "./session";

export async function clientForApi(opts: { edit?: boolean } = {}): Promise<{ s: ClientSession } | { res: NextResponse }> {
  const s = await readClientSession();
  if (!s) return { res: NextResponse.json({ error: "Please sign in again." }, { status: 401 }) };
  if (opts.edit) {
    const self = s.members.find((m) => m.id === s.investorId);
    if (!mayEditFor(s.investorId, s.viewing, self)) {
      return { res: NextResponse.json({ error: "Only they can change their own goals." }, { status: 403 }) };
    }
  }
  return { s };
}
