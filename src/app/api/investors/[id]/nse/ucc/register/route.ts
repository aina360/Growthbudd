/**
 * Register the client on NSE MF Invest — a new UCC from the client master.
 *
 *   GET                          → a draft of NSE's record from the client master + the last attempt
 *   POST { form }                → CLIENTCOMMON183, then FATCA and NSE's activation link
 *   POST { action: "send", regId, channel } → the activation link to the client (dispatch())
 *
 * nse.transact + edit rights on the client. The full bank account number is
 * sent to NSE once and stored masked.
 */
import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { handleApiError } from "@/lib/api/error-handler";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { withTenant } from "@/db/client";
import { nseUccRegistrations } from "@/db/schema/nse";
import { loadNseClient } from "@/lib/nse/access";
import { registerUcc, uccDraft } from "@/lib/nse/service";
import { sendNseLink } from "@/lib/nse/send-link";

export const dynamic = "force-dynamic";

const str = (max: number) => z.string().trim().max(max).default("");
const date = z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/).default("");
const Person = z.object({
  firstName: str(70),
  middleName: str(70),
  lastName: str(70),
  dob: date,
  pan: str(10),
  kycType: str(1),
  ckyc: str(14),
  email: str(50),
  mobile: str(10),
  emailDecl: str(2),
  mobileDecl: str(2),
});
// NSE: 120 characters a line for an Indian address, 40 for an overseas one.
const address = (max: number) => z.object({ line1: str(max), line2: str(max), line3: str(max), city: str(35), state: str(35), pincode: str(10), country: str(35) });
const Form = z.object({
  clientCode: str(10),
  taxStatus: str(2),
  holding: z.enum(["SI", "JO", "AS"]),
  gender: z.enum(["M", "F", "O", ""]),
  occupation: str(2),
  primary: Person,
  second: Person.nullable(),
  third: Person.nullable(),
  guardian: Person.extend({ relation: str(2) }).nullable(),
  clientType: z.enum(["P", "D"]),
  defaultDp: z.enum(["CDSL", "NSDL", ""]),
  dpId: str(16),
  dpClientId: str(16),
  bank: z.object({ accountType: str(2), accountNo: str(40), ifsc: str(11), micr: str(9) }),
  chequeName: str(35),
  address: address(120),
  foreign: address(40).nullable(),
  communication: z.enum(["E", "P", "M"]),
  paperless: z.enum(["Z", "P"]),
  nominationOpt: z.boolean(),
  nominationAsk: z.boolean().optional(),
  nominationAuth: z.enum(["O", "W"]),
  nominees: z
    .array(
      z.object({
        name: str(70),
        relation: str(2),
        sharePct: z.coerce.number().min(0).max(100),
        dob: date,
        minor: z.boolean(),
        guardianName: str(35),
        guardianPan: str(10),
        idType: str(1),
        idNumber: str(20),
        email: str(50),
        mobile: str(10),
        sameAddress: z.boolean(),
        address1: str(40),
        city: str(35),
        pincode: str(10),
        country: str(35),
      })
    )
    .max(3),
  nomineeSoa: z.boolean(),
  fatca: z.object({
    file: z.boolean(),
    placeOfBirth: str(60),
    countryOfBirth: str(3),
    taxResidency: str(3),
    tin: str(20),
    sourceOfWealth: str(2),
    incomeSlab: str(2),
    pep: z.enum(["N", "Y", "R"]),
  }),
});

const Body = z.union([
  z.object({ action: z.literal("send"), regId: z.string().uuid(), channel: z.enum(["email", "whatsapp"]) }),
  z.object({ action: z.literal("register").optional(), form: Form }),
]);

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "nse.transact", session.permissions);
    const a = await withTenant(session.tenantId, (tx) => loadNseClient(tx, session, id, "act"));
    if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status });
    const r = await uccDraft(session.tenantId, id);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
    return NextResponse.json({ form: r.form, last: r.last ? { ...r.last, request: undefined, response: undefined, fatcaResponse: undefined } : null });
  } catch (e) {
    return handleApiError(e);
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "nse.transact", session.permissions);
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      const i = parsed.error.issues[0];
      return NextResponse.json({ error: i ? `${i.path.join(".") || "form"}: ${i.message}` : "Check the form" }, { status: 400 });
    }
    const a = await withTenant(session.tenantId, (tx) => loadNseClient(tx, session, id, "act"));
    if (!a.ok) return NextResponse.json({ error: a.error }, { status: a.status });

    const b = parsed.data;
    if ("regId" in b) {
      const mine = await withTenant(session.tenantId, async (tx) => {
        const [r] = await tx
          .select({ id: nseUccRegistrations.id })
          .from(nseUccRegistrations)
          .where(and(eq(nseUccRegistrations.id, b.regId), eq(nseUccRegistrations.tenantId, session.tenantId), eq(nseUccRegistrations.investorId, id)))
          .limit(1);
        return !!r;
      });
      if (!mine) return NextResponse.json({ error: "Registration not found" }, { status: 404 });
      const r = await sendNseLink(session.tenantId, session.userId, { kind: "ucc", id: b.regId }, b.channel);
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 400 });
      return NextResponse.json(r);
    }

    const r = await registerUcc(session.tenantId, session.userId, id, b.form);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status ?? 502 });
    const g = r.reg;
    return NextResponse.json({
      reg: { id: g.id, clientCode: g.clientCode, status: g.status, remark: g.remark, fatcaStatus: g.fatcaStatus, fatcaRemark: g.fatcaRemark, authLink: g.authLink },
    });
  } catch (e) {
    return handleApiError(e);
  }
}
