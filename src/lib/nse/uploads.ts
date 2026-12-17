/**
 * Signed forms sent to NSE for a client (migration 0363): a physical mandate's
 * scan (MANDATEIMG), a non-individual's FATCA form (FATCAIMG), the account
 * opening form (AOFIMG) and a cancelled cheque (CANCELCHEQUE).
 *
 * The file goes straight to NSE and is never kept; nse_documents records what
 * was sent and NSE's answer. A cheque's account number is read from the
 * client's NSE record on the server (the browser only names the bank), and
 * only its masked form is recorded.
 */
import { and, eq } from "drizzle-orm";
import { withTenant } from "@/db/client";
import { nseDocuments, nseMandates, type NseDocumentKind } from "@/db/schema/nse";
import { recordAudit } from "@/lib/audit";
import { getNseOrderSettings } from "@/lib/kyc/credentials";
import { nsePost } from "@/lib/kyc/nse-client";
import { indiaTodayIso, maskAccount, readUploadAnswer, uploadFileName, uploadPath, uploadPayload, validateUpload, type UploadInput } from "./payloads";
import { callError, fetchUccRecord, notEnabled, type Fail } from "./service";

export type NewUpload = {
  kind: NseDocumentKind;
  fileName: string;
  bytes: Buffer;
  /** Mandate scan: which mandate. */
  mandateId?: string | null;
  /** Cancelled cheque: which of the client's banks on NSE (1–5). */
  bankIndex?: number | null;
};

export type DocumentRow = typeof nseDocuments.$inferSelect;

export async function uploadNseForm(
  tenantId: string,
  userId: string,
  client: { id: string; nseUccCode: string | null; pan: string | null },
  u: NewUpload
): Promise<{ ok: true; document: DocumentRow } | Fail> {
  const creds = await withTenant(tenantId, (tx) => getNseOrderSettings(tx, tenantId));
  if (!creds) return notEnabled;
  const clientCode = client.nseUccCode ?? "";
  const ext = (u.fileName.split(".").pop() ?? "").toLowerCase();
  const base64 = u.bytes.toString("base64");

  let input: UploadInput;
  let reference: string | null = null;
  if (u.kind === "mandate") {
    const mandateId = (u.mandateId ?? "").trim();
    const known = await withTenant(tenantId, (tx) =>
      tx
        .select({ id: nseMandates.id })
        .from(nseMandates)
        .where(and(eq(nseMandates.tenantId, tenantId), eq(nseMandates.mandateId, mandateId), eq(nseMandates.clientCode, clientCode)))
        .limit(1)
    );
    if (!known.length) return { ok: false, error: "That mandate is not on this client's NSE record.", status: 400 };
    input = { kind: "mandate", clientCode, mandateId, ext, base64 };
    reference = mandateId;
  } else if (u.kind === "fatca") {
    const pan = (client.pan ?? "").trim().toUpperCase();
    input = { kind: "fatca", clientCode, pan, ext, base64 };
    reference = pan ? `PAN …${pan.slice(-4)}` : null;
  } else if (u.kind === "aof") {
    input = { kind: "aof", clientCode, ext, base64 };
    reference = "Account opening form";
  } else {
    if (!clientCode) return { ok: false, error: "The client has no NSE UCC.", status: 400 };
    const rec = await fetchUccRecord(creds, clientCode);
    if ("ok" in rec && rec.ok === false) return rec as Fail;
    const r = rec as Record<string, unknown>;
    const idx = u.bankIndex ?? 1;
    const accountNo = String(r[`account_no_${idx}`] ?? "").trim();
    const ifsc = String(r[`ifsc_code_${idx}`] ?? "").trim().toUpperCase();
    const accountType = String(r[`account_type_${idx}`] ?? "").trim().toUpperCase() || "SB";
    if (!accountNo) return { ok: false, error: "That bank is not on the client's NSE record.", status: 400 };
    input = { kind: "cheque", clientCode, accountNo, ifsc, accountType, ext, base64 };
    reference = maskAccount(accountNo);
  }

  const errors = validateUpload(input, u.bytes.length);
  if (errors.length) return { ok: false, error: errors.join(" "), status: 400 };
  const fileName = uploadFileName(u.kind, clientCode, ext, indiaTodayIso());

  const call = await nsePost(creds, uploadPath(u.kind), uploadPayload(input, fileName), 120_000);
  const ans = call.ok ? readUploadAnswer(call.body) : null;
  const ok = !!ans?.success;
  const remark = !call.ok ? callError(call) : !ans ? "NSE's answer could not be read." : ans.remark;

  const document = await withTenant(tenantId, async (tx) => {
    const [row] = await tx
      .insert(nseDocuments)
      .values({
        tenantId,
        investorId: client.id,
        clientCode,
        kind: u.kind,
        reference,
        fileName,
        fileSize: u.bytes.length,
        status: ok ? "uploaded" : "failed",
        remark,
        uploadedBy: userId,
      })
      .returning();
    await recordAudit(tx, {
      tenantId,
      actorUserId: userId,
      action: ok ? "nse.document.uploaded" : "nse.document.failed",
      entityType: "investor",
      entityId: client.id,
      after: { kind: u.kind, reference, fileName, remark },
    });
    return row;
  });
  if (!ok) return { ok: false, error: remark || "NSE did not take the file." };
  return { ok: true, document };
}
