/**
 * Linking the firm's existing NSE client codes (lib/nse/ucc-scan.ts). Owner
 * only — it reads the firm's whole client list on NSE.
 *
 *   GET  ?show=exact|ambiguous|other_code|none|linked|dismissed
 *        → scan progress, counts per group, and that group's codes
 *   POST { action: "start", from }        start / restart the scan
 *   POST { action: "step" }               read the next few weeks
 *   POST { action: "rescan" }             read registrations since the last scan
 *   POST { action: "link", candidateId, investorId }
 *   POST { action: "link_all" }           every code with exactly one matching client
 *   POST { action: "dismiss", candidateId, undo? }
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSession } from "@/lib/auth/session";
import { dismissCandidate, linkAllExact, linkCandidate, listCandidates, rescanRecent, scanProgress, startUccScan, stepUccScan } from "@/lib/nse/ucc-scan";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const SHOW = ["exact", "ambiguous", "other_code", "none", "linked", "dismissed"] as const;

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  z.object({ action: z.literal("step") }),
  z.object({ action: z.literal("rescan") }),
  z.object({ action: z.literal("link"), candidateId: z.string().uuid(), investorId: z.string().uuid() }),
  z.object({ action: z.literal("link_all") }),
  z.object({ action: z.literal("dismiss"), candidateId: z.string().uuid(), undo: z.boolean().optional() }),
]);

function ownerOnly(roles: string[]) {
  return roles.includes("owner") ? null : NextResponse.json({ error: "Only the firm owner can link NSE client codes in bulk." }, { status: 403 });
}

export async function GET(req: NextRequest) {
  const session = await requireSession();
  const denied = ownerOnly(session.roles);
  if (denied) return denied;
  const raw = req.nextUrl.searchParams.get("show") ?? "exact";
  const show = (SHOW as readonly string[]).includes(raw) ? (raw as (typeof SHOW)[number]) : "exact";
  const [progress, list] = await Promise.all([scanProgress(session.tenantId), listCandidates(session.tenantId, show)]);
  return NextResponse.json({ progress, ...list });
}

export async function POST(req: NextRequest) {
  const session = await requireSession();
  const denied = ownerOnly(session.roles);
  if (denied) return denied;
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const b = parsed.data;
  const t = session.tenantId;
  const u = session.userId;

  const r =
    b.action === "start" ? await startUccScan(t, u, b.from)
    : b.action === "step" ? await stepUccScan(t)
    : b.action === "rescan" ? await rescanRecent(t, u)
    : b.action === "link" ? await linkCandidate(t, u, b.candidateId, b.investorId)
    : b.action === "link_all" ? await linkAllExact(t, u)
    : await dismissCandidate(t, u, b.candidateId, b.undo);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
  return NextResponse.json(r);
}
