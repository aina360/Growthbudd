/**
 * RTA import worker.
 *
 * Parsing a real RTA master (CAMS R9 / KFintech MFSD — a ~10 MB zip that
 * expands to a large spreadsheet) is CPU- and memory-heavy: it OOM-crashed or
 * event-loop-blocked the WEB server when done inside the upload request,
 * 503-ing the whole site for every user. So the upload route now only records
 * the import row + enqueues a job here; this worker does the actual work in the
 * isolated worker process (concurrency 1 — one heavy parse at a time).
 *
 * Flow per job:
 *   1. mark the rta_file_imports row `parsing`
 *   2. fetch the object from S3 by key, checksum it (dedupe)
 *   3. unzip (password) if needed, decode to canonical pipe text
 *   4. run processRtaFile() in one tenant transaction
 *   5. update the row with status + counters (completed | partial | failed | rejected)
 *
 * A reaper marks rows stuck in `parsing` (worker died mid-job) as failed so the
 * UI poll resolves instead of spinning forever.
 */

import { Worker } from "bullmq";
import IORedis from "ioredis";
import { createHash } from "crypto";
import { sql } from "drizzle-orm";
import { withTenant, withSystem } from "@/db/client";
import { processRtaFile } from "@/lib/rta/process";
import { decodeRtaToText } from "@/lib/rta/decode";
import { extractRtaFileFromZip, describeZip } from "@/lib/rta/unzip";
// RTA zip is uploaded to S3 (full file, no web-server body cap), parsed, then
// deleted from S3 immediately — transient, never retained.
import { getObjectBytes, deleteObject, putObject } from "@/lib/storage/s3";
import type { RtaSource, RtaFileKind } from "@/db/schema/rta_imports";
import { captureError } from "@/lib/observability/capture";
import { parseRtaCsv, parseRtaRows } from "@/lib/rta";
import { Q, RTA_BACKGROUND_PRIORITY } from "./queues";
import { importRtaFolios, type RtaImportSummary } from "@/lib/rta/import";
import { isSpreadsheet, readSpreadsheetToRows } from "@/lib/rta/xls";
import { isEncryptedOffice, openEncryptedOffice, encryptedOfficeMessage } from "@/lib/rta/office-decrypt";
import { RICH_KINDS, classifyMailback, isSipRejectionFileName } from "@/lib/rta/classify-mailback";
import { reconcileSipKind } from "@/lib/rta/sip-kind";
import { appendMailbackPassword, getMailbackPasswords, passwordsToTry } from "@/lib/rta/mailback-config";
import { matchBookedBusinessAfterImport } from "@/lib/business/rta-match";
import { materialiseSipRejectionsAfterImport } from "@/lib/rta/sip-rejection-rows";
import { inferKycFromHoldingsAfterImport } from "@/lib/kyc/holder-inference";
import { passwordVariants } from "@/lib/rta/password-variants";
import { createNotification } from "@/lib/notifications/create";
import { retireEmptyPlaceholdersAfterImport } from "@/lib/rta/placeholder-sweep";
import { restoreTrashedHoldersAfterImport } from "@/lib/investors/holds-money";
import { reactivateReturningClientsAfterImport } from "@/lib/investors/client-return";
import { warnIfOverClientLimitAfterImport } from "@/lib/billing/client-limit";
import { syncRtaJourneysAfterImport } from "@/lib/blueprints/rta-route";

export type RtaImportJob = {
  importId: string;
  tenantId: string;
  source: RtaSource;
  kind: RtaFileKind;
  /** S3 object key the browser PUT the file to. */
  key: string;
  filename: string;
  /** @deprecated single-password shape — still honoured, superseded by `passwords`. */
  password?: string;
  /** Every saved password for this source, tried in order until one opens the archive. */
  passwords?: string[];
  /** A person typed `password` for this upload and asked for it to be kept when it proves right. */
  rememberPassword?: boolean;
  /**
   * More passwords typed for this upload (the bulk uploader takes several, one per line). Tried after the saved
   * ones; with `rememberPassword`, whichever of them (or `password`) actually opens the archive is kept.
   */
  typedPasswords?: string[];
  userId: string;
  branchId?: string | null;
  roles: string[];
};


async function markFailed(
  job: RtaImportJob,
  reason: string,
  extra?: { checksum?: string; sizeBytes?: number }
) {
  const ctx = { userId: job.userId, branchId: job.branchId ?? undefined, roles: job.roles };
  await withTenant(
    job.tenantId,
    async (tx) => {
      await tx.execute(sql`
        UPDATE rta_file_imports
        SET status = 'failed', parsed_at = now(), remarks = ${sanitizeText(reason.slice(0, 1000))},
            file_checksum = COALESCE(${extra?.checksum ?? null}, file_checksum),
            file_size_bytes = COALESCE(${extra?.sizeBytes ?? null}, file_size_bytes)
        WHERE id = ${job.importId}::uuid
      `);
    },
    ctx
  );
}

/**
 * A ZIP that will not open with THIS firm's saved password is almost never a
 * problem to fix — it is somebody else's file.
 *
 * The mailback address receives whatever the firm forwards, and firms commonly
 * subscribe to the same registrar through more than one platform. Those other
 * platforms' archives are encrypted with THEIR password, land in the same
 * mailbox, and can outnumber the firm's own files several to one.
 *
 * Reporting them as `failed` buried the real failures in noise and implied the
 * operator had something to fix. They are recorded as `rejected` — "not ours,
 * ignored" — which is exactly what the status already means.
 */
function isWrongPasswordError(message: string | undefined): boolean {
  return /invalid password|wrong password|password/i.test(message ?? "");
}

/**
 * Strip characters Postgres's `text` type rejects outright before a value ever
 * reaches a query.
 *
 * A CAMS `.dbf` master reaching the rich-import path with no `.dbf` support
 * (fixed above, in xls.ts) got read as latin-1 CSV text — turning its binary
 * field-descriptor table (which embeds NUL bytes by DBF's own format) into an
 * "unrecognised format" error message THAT ITSELF CONTAINED NUL BYTES. Writing
 * that message to `remarks` threw `invalid byte sequence for encoding "UTF8":
 * 0x00` — a Postgres text column cannot hold a NUL character at all — and because that
 * threw INSIDE the very statement recording the failure, the row was left
 * orphaned in `parsing` with no reason ever saved, rescued only later by the
 * 60-minute reaper.
 *
 * Fixing the DBF gap stops THIS file from producing NUL-laden text. This is
 * the second, independent layer: whatever OTHER file format someday produces
 * similar garbage, the write that records the failure must never be able to
 * fail because of it — recording *some* reason beats losing the reason AND
 * leaving the row to be silently reaped.
 */
function sanitizeText(s: string | null | undefined): string | null {
  if (s == null) return null;
  // eslint-disable-next-line no-control-regex -- deliberately stripping NUL + other C0 control chars
  return s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
}

/** Merge the deprecated singular field with the new list, de-duplicated, in order. */
function candidatePasswords(job: { password?: string; passwords?: string[]; typedPasswords?: string[] }): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const p of [...(job.passwords ?? []), ...(job.typedPasswords ?? [])]) {
    if (p && !seen.has(p)) {
      out.push(p);
      seen.add(p);
    }
  }
  if (job.password && !seen.has(job.password)) out.push(job.password);
  return out;
}

/**
 * Try every saved password against a ZIP until one opens it.
 *
 * A firm can hold more than one password for the same registrar — a second ARN
 * registered separately, a rotated password kept alongside the old one during
 * transition. Trying them all here is what makes "not ours" mean what it says:
 * a file is only rejected once EVERY password this firm owns has failed on it,
 * not just the first one we happened to try.
 *
 * Returns the opened file, or null with the LAST error seen (a non-password
 * error — corrupt archive, unsupported format — takes priority when mixed with
 * password errors, since that's the more actionable diagnosis to surface).
 */
async function openWithAnyPassword(
  buf: Buffer,
  passwords: string[]
): Promise<
  | {
      ok: true;
      data: Uint8Array;
      filename: string;
      others: Array<{ filename: string; data: Uint8Array }>;
      /** The password as held (typed / saved). */
      usedPassword?: string;
      /** The exact form of it that opened the archive (see passwordVariants). */
      usedExact?: string;
    }
  | { ok: false; error: any; triedCount: number }
> {
  // Each password is tried as held and in the few other forms it may really be
  // in (trailing space, UTF-8 bytes — see passwordVariants). `triedCount` still
  // counts DIFFERENT passwords, not forms, so the message to the person is unchanged.
  const tryList: Array<{ base: string | undefined; exact: string | undefined }> = passwords.length
    ? passwords.flatMap((base) => passwordVariants(base).map((exact) => ({ base, exact })))
    : [{ base: undefined, exact: undefined }];
  let lastNonPasswordErr: any = null;
  let lastErr: any = null;
  for (const { base, exact } of tryList) {
    try {
      const r = await extractRtaFileFromZip(new Uint8Array(buf), exact);
      return { ok: true, data: r.data, filename: r.filename, others: r.others, usedPassword: base, usedExact: exact };
    } catch (e: any) {
      lastErr = e;
      if (!isWrongPasswordError(e?.message)) lastNonPasswordErr = e;
    }
  }
  return { ok: false, error: lastNonPasswordErr ?? lastErr, triedCount: passwords.length || 1 };
}

/** Build the right message/status for an unzip failure, aware of how many passwords were tried. */
function classifyUnzipFailure(
  error: any,
  triedCount: number,
  hadAnyPassword: boolean,
  zipInfo?: string,
): { rejected: boolean; message: string } {
  if (hadAnyPassword && isWrongPasswordError(error?.message)) {
    // Say exactly what was tried. "The only one saved" hid the fact that a
    // password typed on the key button, when it equals the saved one, adds nothing —
    // the file simply wants a different password than every one the CRM holds.
    const tried =
      triedCount > 1
        ? `none of the ${triedCount} different passwords tried (saved ones and any you typed) opened the archive`
        : `the only password tried (the saved one — a typed one that matches it counts as the same) did not open the archive`;
    // CAMS names the request inside the archive (describeZip); point at it, so the
    // firm can find that schedule in CAMS's Auto Mailback Queue and the password it was set up with.
    const camsReq = zipInfo?.match(/CAMS request ([^\]]+)$/)?.[1];
    const where = camsReq
      ? `It came from CAMS request ${camsReq} — find that Query Ref in CAMS → Auto Mailback Queue: that request was set up with a different password. `
      : "";
    return {
      rejected: true,
      message:
        `Not opened — ${tried}${zipInfo ? ` [ZIP: ${zipInfo}]` : ""}. ` +
        where +
        `This file was protected with another password: a registrar lets one be set on each request or schedule. ` +
        `Type that one on the key button (it must differ from the ones already saved), or re-create the schedule with the saved password.`,
    };
  }
  return { rejected: false, message: `Could not open the zip — ${error?.message ?? "unsupported archive"}.` };
}

/**
 * A person typed a ZIP password in the upload dialog and the archive opened with
 * it: keep it with the firm's saved ones, so the NEXT file with that password
 * (an automatic mailback, a re-import) opens by itself instead of being
 * rejected — the same typing used to be forgotten the moment the job ended.
 * Only when they asked ("Remember this password"), only a password that proved
 * right, only one not already saved. Other locked files then get another try.
 */
async function rememberTypedPassword(
  job: { tenantId?: string; password?: string; passwords?: string[]; typedPasswords?: string[]; rememberPassword?: boolean },
  source: string | undefined,
  used: string | undefined,
  usedExact?: string,
): Promise<void> {
  // Only a password a PERSON typed for this upload is ever kept, and only when it was the one that opened the file.
  const typed = [...(job.typedPasswords ?? []), ...(job.password ? [job.password] : [])];
  if (!job.rememberPassword || !job.tenantId || !used || !typed.includes(used)) return;
  // Keep the form that actually opened the archive (it can differ from what was typed).
  const toKeep = usedExact ?? used;
  if ((job.passwords ?? []).includes(toKeep)) return;
  if (source !== "cams" && source !== "kfintech") return;
  const tenantId = job.tenantId;
  try {
    await withTenant(tenantId, async (tx) => {
      await appendMailbackPassword(tx, tenantId, source, { label: "Remembered from an upload", password: toKeep });
    });
    await enqueueRejectedRescan(tenantId, source);
  } catch (e) {
    captureError("[rta-import] could not remember the typed ZIP password", e, { tenantId });
  }
}

async function markRejected(job: RtaImportJob, reason: string, extra?: { checksum?: string; sizeBytes?: number }) {
  const ctx = { userId: job.userId, branchId: job.branchId ?? undefined, roles: job.roles };
  await withTenant(
    job.tenantId,
    async (tx) => {
      await tx.execute(sql`
        UPDATE rta_file_imports
        SET status = 'rejected', parsed_at = now(), remarks = ${sanitizeText(reason.slice(0, 1000))},
            file_checksum = COALESCE(${extra?.checksum ?? null}, file_checksum),
            file_size_bytes = COALESCE(${extra?.sizeBytes ?? null}, file_size_bytes)
        WHERE id = ${job.importId}::uuid
      `);
    },
    ctx
  );
}

/**
 * Idempotency guard. A worker restart (deploy / OOM) can leave a job 'stalled',
 * which BullMQ re-runs once. If the import already reached a terminal state the
 * re-run MUST be a no-op: the first run already deleted the transient S3 object,
 * so re-reading it throws "The specified key does not exist" — which, worse,
 * would CLOBBER a completed import back to failed. Skip when the row is terminal.
 */
async function importAlreadyFinished(job: {
  tenantId?: string;
  importId?: string;
  userId?: string;
  branchId?: string | null;
  roles?: string[];
}): Promise<boolean> {
  if (!job.tenantId || !job.importId || !job.userId) return false;
  try {
    return await withTenant(
      job.tenantId,
      async (tx) => {
        const r = await tx.execute(
          sql`SELECT status FROM rta_file_imports WHERE id = ${job.importId}::uuid LIMIT 1`
        );
        const st = (r.rows?.[0] as any)?.status as string | undefined;
        // ONLY a genuinely finished import counts. 'failed' and 'rejected' used
        // to be listed here too, which made every retry a silent no-op — and,
        // because the caller deletes the S3 object on this path, the retry also
        // DESTROYED the file it was meant to recover. That defeated the whole
        // point of keeping files on failure (see the `finally` block below):
        // re-queueing after a password fix deleted the archive instead of
        // importing it. A failed/rejected row must always be reprocessable.
        //
        // 'partial' is reprocessable too, and for the same reason: its skipped
        // rows are waiting on a folio master that may since have arrived. That
        // is safe because the row writes upsert, so a repeat is idempotent, and
        // because importSucceeded() no longer purges partial files — the object
        // is still there to re-read. Only 'completed' short-circuits, which is
        // the stalled-job case this guard was written for: that file IS gone.
        return st === "completed";
      },
      { userId: job.userId, branchId: job.branchId ?? undefined, roles: job.roles ?? [] }
    );
  } catch {
    return false; // can't check → let the job run rather than silently drop it
  }
}

/** The actual import. Exported so it can be unit-tested / invoked one-off. */
export async function runRtaImportJob(job: RtaImportJob): Promise<void> {
  const ctx = { userId: job.userId, branchId: job.branchId ?? undefined, roles: job.roles };
  const { importId, tenantId, source, key, filename } = job;
  let kind = job.kind;

  // 1. Mark parsing.
  await withTenant(
    tenantId,
    async (tx) => {
      await tx.execute(sql`
        UPDATE rta_file_imports SET status = 'parsing', parsed_at = now() WHERE id = ${importId}::uuid
      `);
    },
    ctx
  );

  // 2. Read the full file from S3 (uploaded directly by the browser).
  let buf: Buffer;
  try {
    buf = await getObjectBytes(key);
  } catch (e: any) {
    await markFailed(job, `Could not read the uploaded file from storage — ${e?.message ?? "object not found"}.`);
    return;
  }
  if (buf.length === 0) {
    await markFailed(job, "empty upload — no file received");
    return;
  }
  // NO blanket size cap. A CAMS/KFintech master is legitimately hundreds of MB
  // and CSV/TXT never enters SheetJS — it is read as a string and streamed into
  // the parsers, so its cost is linear and bounded. The ONLY format that needs a
  // ceiling is a spreadsheet (.xls/.xlsx/.xlsb/.xlsm/.dbf), because XLSX.read()
  // materialises the entire workbook as an in-memory cell graph; that guard
  // lives in decodeRtaToText (SPREADSHEET_MAX_BYTES, tunable via
  // RTA_SPREADSHEET_MAX_BYTES) and is applied AFTER unzip, to the real payload
  // rather than to the compressed archive.

  // Checksum the ORIGINAL bytes so re-uploading the identical file dedupes.
  const checksum = createHash("sha256").update(buf).digest("hex");

  // NOTE: we deliberately do NOT hard-reject a re-uploaded (same-checksum) file.
  // The feed processors are upsert-idempotent (and the master/rich path upserts),
  // so re-importing is safe — and blocking it stranded users who needed to retry
  // a previously-failed or partial import. Re-import just refreshes in place.

  // 3. Unzip (password-protected RTA mailbacks) then decode to pipe text.
  let dataBuf = buf;
  let innerName = filename;
  const isZip = buf.length > 1 && buf[0] === 0x50 && buf[1] === 0x4b;
  if (isZip) {
    const passwords = candidatePasswords(job);
    const opened = await openWithAnyPassword(buf, passwords);
    if (!opened.ok) {
      const extra = { checksum, sizeBytes: buf.length };
      const verdict = classifyUnzipFailure(opened.error, opened.triedCount, passwords.length > 0, await describeZip(new Uint8Array(buf)));
      if (verdict.rejected) await markRejected(job, verdict.message, extra);
      else await markFailed(job, verdict.message, extra);
      return;
    }
    await rememberTypedPassword(job, (job as any).source, opened.usedPassword, opened.usedExact);
    dataBuf = Buffer.from(opened.data);
    innerName = opened.filename;
    // The ZIP's own name decided the kind, but the file INSIDE may say what it is: a bounce / SIP
    // rejection report packed in a ZIP named after another report. Its own name wins, so the
    // file is read as a rejection report and its rows reach the SIP Rejections page.
    if (isSipRejectionFileName(innerName) && kind !== "sip_rejection_report") {
      kind = "sip_rejection_report";
      await withTenant(
        tenantId,
        async (tx) => {
          await tx.execute(sql`
            UPDATE rta_file_imports
               SET kind = 'sip_rejection_report',
                   remarks = ${sanitizeText(`Read as a SIP rejection report: the file inside the ZIP (${innerName.slice(0, 120)}) is one`)}
             WHERE id = ${importId}::uuid`);
        },
        ctx,
      );
    }
    if (opened.others.length) {
      await queueUnpackedSiblings(job, opened.others).catch((e) =>
        captureError("[rta-import] could not queue the other files in a ZIP", e, { importId, tenantId }),
      );
    }
  }

  // A password-protected Excel (a CAMS .xls that is an encrypted workbook) is opened with the
  // firm's saved passwords, the same ones its ZIPs use. Left alone it fell through to the
  // text reader and read as "49 data lines, layout not recognised" — a password problem
  // dressed up as a parser one.
  if (isEncryptedOffice(dataBuf)) {
    const passwords = candidatePasswords(job);
    const opened = await openEncryptedOffice(dataBuf, passwords);
    if (!opened.ok) {
      await markRejected(job, encryptedOfficeMessage(opened.triedCount), { checksum, sizeBytes: buf.length });
      return;
    }
    await rememberTypedPassword(job, (job as any).source, opened.usedPassword);
    dataBuf = opened.data;
  }

  // Decode can legitimately REFUSE — a spreadsheet too large to hold in memory
  // (RtaFileTooLargeError). That message tells the operator exactly what to
  // change, so it has to land on the row; letting it escape to BullMQ leaves the
  // row stuck in 'parsing' with the advice buried in the worker log.
  let text: string;
  try {
    text = decodeRtaToText(dataBuf, innerName);
  } catch (e: any) {
    await markFailed(job, e?.message ?? "Could not decode the file.", { checksum, sizeBytes: buf.length });
    return;
  }
  // Free the large buffers before the (memory-heavy) parse so they can be GC'd.
  dataBuf = Buffer.alloc(0);
  buf = Buffer.alloc(0);

  // A SIP register uploaded under another kind (the dialog starts on "Daily transaction feed") is read
  // as what it is — otherwise it "completes" having written no SIP (lib/rta/sip-kind.ts).
  const sipFix = reconcileSipKind(kind, innerName, text);
  if (sipFix) {
    const was = kind;
    kind = sipFix.kind;
    await withTenant(
      tenantId,
      async (tx) => {
        await tx.execute(sql`
          UPDATE rta_file_imports
             SET kind = ${kind},
                 remarks = ${sanitizeText(`Read as a SIP register, not as "${was.replace(/_/g, " ")}": ${sipFix.why}`)}
           WHERE id = ${importId}::uuid`);
      },
      ctx,
    );
  }

  // 4 + 5. Process in one tenant transaction, then persist counters.
  try {
    await withTenant(
      tenantId,
      async (tx) => {
        let outcome;
        let failure: string | null = null;
        try {
          outcome = await processRtaFile(tx, { tenantId, source, kind, text, importId });
        } catch (e: any) {
          failure = e?.message ?? "Unknown parser error";
        }

        if (failure || !outcome) {
          await tx.execute(sql`
            UPDATE rta_file_imports
            SET status = 'failed', parsed_at = now(), file_checksum = ${checksum},
                file_size_bytes = ${dataLen(text)},
                remarks = ${failure ?? "unknown error"}
            WHERE id = ${importId}::uuid
          `);
          return;
        }

        // A file with real data lines from which the parser read NOTHING is a
        // layout we do not understand — not an empty report. It used to be
        // "completed · 0 rows" with the empty-report note below, so a whole
        // file's transactions vanished looking like success (29 Oct 2026: 19 of
        // Ahpal's 22 CAMS transaction files). Three lines is the floor so a
        // trailer like "END OF REPORT" is not mistaken for data.
        const unreadLines = outcome.rowsTotal === 0 ? dataLineCount(text) : 0;
        const unreadable = unreadLines >= 3;

        const status = unreadable
          ? "failed"
          : outcome.rowsFailed > 0 || outcome.rowsSkipped > 0
            ? outcome.rowsImported === 0
              ? "failed"
              : "partial"
            : "completed";

        // "completed · 0 rows" reads exactly like a silent failure, and it sent
        // us hunting for a parser bug that did not exist. A registrar quite
        // legitimately returns a report with only a header row — KFintech's
        // MFSD313 SIP register does it whenever no SIP was registered in the
        // period. Say so, so the next person doesn't have to re-derive it.
        const emptyNote = unreadable
          ? `The file has ${unreadLines} data lines but none could be read — its layout is not one this importer recognises, so nothing was imported. ` +
            `First line: ${sanitizeText((text.split(/\r?\n/)[0] ?? "").slice(0, 200))}`
          : outcome.rowsTotal === 0
            ? "The registrar returned an empty report — a header row and no data. Nothing to import; this is not an error."
            : null;

        await tx.execute(sql`
          UPDATE rta_file_imports
          SET status = ${status}, parsed_at = now(), file_checksum = ${checksum},
              -- Clear a stale FAILURE remark when the file later imports fine.
              -- A row that was 'rejected' ("Not this firm's file — the archive is
              -- encrypted with a different password") and is now 'completed' kept
              -- that text forever, so Recent Uploads showed a rejection message on
              -- a healthy row: 1,146 files across production read that way.
              -- status on the right-hand side is the PRE-update value, so this
              -- only fires on a genuine failure-to-success transition and leaves
              -- provenance notes ("Auto-imported from forwarded email …") intact.
              remarks = COALESCE(
                ${emptyNote},
                CASE WHEN status IN ('rejected', 'failed') THEN NULL ELSE remarks END
              ),
              period_start = ${isoDateOrToday(outcome.periodStart)}::date,
              period_end = ${isoDateOrToday(outcome.periodEnd)}::date,
              rows_total = ${outcome.rowsTotal},
              rows_imported = ${outcome.rowsImported},
              rows_skipped = ${outcome.rowsSkipped},
              rows_failed = ${outcome.rowsFailed},
              sip_summary = ${outcome.summary ? JSON.stringify(outcome.summary) : null}::jsonb,
              errors = ${JSON.stringify(
                // Postgres's jsonb parser rejects an embedded NUL character escape outright
                // ("unsupported Unicode escape sequence") — the same NUL
                // restriction as a text column, just enforced at JSON-parse
                // time instead of at the encoding layer. JSON.stringify
                // always escapes a raw NUL char in a JS string to that exact
                // sequence, so stripping it from each reason BEFORE
                // stringifying (not after — regexing finished JSON text is
                // fragile) is what keeps this cast from throwing the same way
                // the `remarks` write above did.
                outcome.errors.map((e) => ({ ...e, reason: sanitizeText(e.reason) }))
              )}::jsonb
          WHERE id = ${importId}::uuid
        `);
      },
      ctx
    );
  } catch (e: any) {
    await markFailed(job, e?.message ?? "import failed", { checksum });
  }
}

/**
 * The other data files of a ZIP become imports of their own. Their bytes are
 * already decrypted, so they need no password; each is classified by its own
 * name, falling back to the parent's report type. A file this firm already
 * holds (same checksum) is not queued twice, so re-running the parent is safe.
 */
async function queueUnpackedSiblings(
  job: RtaImportJob,
  others: Array<{ filename: string; data: Uint8Array }>,
): Promise<void> {
  for (const o of others) {
    const bytes = Buffer.from(o.data);
    if (!bytes.length) continue;
    const checksum = createHash("sha256").update(bytes).digest("hex");
    const seen = await withSystem(async (tx) =>
      (await tx.execute(sql`
        SELECT 1 FROM rta_file_imports
         WHERE tenant_id = ${job.tenantId}::uuid AND file_checksum = ${checksum} AND deleted_at IS NULL
         LIMIT 1`)).rows.length > 0,
    );
    if (seen) continue;
    const cls = classifyMailback(o.filename, null);
    const source = cls?.source ?? job.source;
    const kind = cls?.kind ?? job.kind;
    const safe = o.filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80);
    const key = `tenants/${job.tenantId}/rta/${Date.now()}-unpacked-${safe}`;
    await putObject(key, bytes, "application/octet-stream");
    const id = await withSystem(async (tx) => {
      const r = await tx.execute(sql`
        INSERT INTO rta_file_imports (
          tenant_id, source, kind, period_start, period_end,
          file_name, file_key, file_size_bytes, file_checksum, status, remarks
        ) VALUES (
          ${job.tenantId}::uuid, ${source}, ${kind}, current_date, current_date,
          ${o.filename.slice(0, 250)}, ${key}, ${bytes.length}, ${checksum}, 'uploaded',
          ${sanitizeText(`Unpacked from ${job.filename}`)}
        )
        RETURNING id`);
      return String((r.rows[0] as { id: string }).id);
    });
    await queueImport({ id, source, kind, file_name: o.filename, file_key: key }, job.tenantId, []);
  }
}

/** Queue the import of a stored file (feed processor, or the rich engine for masters). */
async function queueImport(
  r: { id: string; source: RtaSource; kind: RtaFileKind; file_name: string; file_key: string },
  tenantId: string,
  passwords: string[],
): Promise<void> {
  const jobOpts = { attempts: 1, removeOnComplete: true, removeOnFail: { age: 3600 }, priority: RTA_BACKGROUND_PRIORITY } as const;
  if (RICH_KINDS.has(r.kind)) {
    await Q.rtaImport().add(
      "rich-import",
      {
        mode: "rich", importId: r.id, tenantId, key: r.file_key,
        filename: r.file_name, passwords, rta: r.source, reportType: "",
        dryRun: false, assignToMe: false, userId: SYSTEM_USER, roles: [],
      },
      jobOpts,
    );
    return;
  }
  await Q.rtaImport().add(
    "import",
    {
      importId: r.id, tenantId, source: r.source, kind: r.kind,
      key: r.file_key, filename: r.file_name, passwords,
      userId: SYSTEM_USER, roles: [],
    },
    jobOpts,
  );
}

/** Did this import actually write anything? Gates the whole-firm passes after a job. */
async function importLanded(importId?: string): Promise<boolean> {
  if (!importId) return false;
  try {
    return await withSystem(async (tx) => {
      const r = await tx.execute(sql`SELECT status FROM rta_file_imports WHERE id = ${importId}::uuid`);
      const st = (r.rows[0] as { status?: string } | undefined)?.status;
      return st === "completed" || st === "partial";
    });
  } catch {
    return true; // can't tell → run them, as before
  }
}

/** Non-blank lines after the header — how much data a file actually carried. */
function dataLineCount(text: string): number {
  let n = 0;
  for (const line of text.split(/\r?\n/)) if (line.trim()) n++;
  return Math.max(0, n - 1);
}

/** Byte length of the decoded text (file_size_bytes when the original buffer is freed). */
function dataLen(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

/**
 * Guard a derived period date before it reaches a `::date` cast.
 *
 * periodStart/periodEnd are the min/max of whatever the parser read out of the
 * date column. When a report has an unexpected layout those can come back as
 * junk — a real KFintech feed produced `period_start='42'`, `period_end='Status'`
 * — and Postgres then rejects the ENTIRE status UPDATE. The import's real row
 * counts were lost and the operator saw a raw SQL dump as the failure reason.
 *
 * A wrong-but-valid date is a cosmetic problem; a failed status write is not.
 */
function isoDateOrToday(v: unknown): string {
  const s = String(v ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date().toISOString().slice(0, 10);
  return Number.isNaN(new Date(`${s}T00:00:00Z`).getTime()) ? new Date().toISOString().slice(0, 10) : s;
}

/**
 * Did this job's row actually end up imported? Drives whether the source file is
 * purged from S3 — a failed import KEEPS its file so a credential fix can retry
 * it. `partial` counts as done: rows landed, and the skipped ones are recorded
 * per-row, so re-running the whole file adds nothing.
 */
async function importSucceeded(job: { importId?: string }): Promise<boolean> {
  if (!job?.importId) return false;
  try {
    return await withSystem(async (tx) => {
      const r = await tx.execute(sql`
        SELECT status FROM rta_file_imports WHERE id = ${job.importId}::uuid LIMIT 1
      `);
      const status = (r.rows[0] as any)?.status as string | undefined;
      // 'partial' deliberately does NOT purge. A partial import is one where
      // some rows were skipped for a reason that resolves later — nearly always
      // "folio not in client master", because the transaction feed arrived
      // before the folio master. Once the master imports, re-running the feed
      // picks those rows up. Purging on 'partial' threw the file away and made
      // the skipped rows permanently unrecoverable: one KFintech feed for VSN
      // Financial Services dropped 198 rows across 11 folios that way.
      return status === "completed";
    });
  } catch {
    // If we can't tell, keep the file. Retaining a stale object is cheap;
    // deleting one that's still needed is not recoverable.
    return false;
  }
}

/**
 * True when no OTHER import row still needs this S3 object.
 *
 * The same registrar mail forwarded from several mailboxes creates several
 * `rta_file_imports` rows pointing at ONE object. Purging on the first success
 * deleted the file while its siblings were still queued, so they failed with
 * "The specified key does not exist" and were recorded as real failures —
 * turning a harmless duplicate into a fake error and, worse, into an
 * unrecoverable one once the mail aged out of the registrar's link window.
 *
 * A sibling that has already reached a terminal state doesn't count: `completed`
 * is done with the bytes, and `rejected`/`failed` keep the object only so a
 * credential fix can retry — but that retry re-reads from S3, so the object must
 * survive for them too. Hence: keep the object while ANY other live row points
 * at it, terminal or not, and let the retention sweep reclaim it later.
 */
async function isLastLiveClaimOnObject(key: string, selfImportId?: string): Promise<boolean> {
  try {
    return await withSystem(async (tx) => {
      const r = await tx.execute(sql`
        SELECT count(*)::int AS n
        FROM rta_file_imports
        WHERE file_key = ${key}
          AND deleted_at IS NULL
          AND id <> ${selfImportId ?? "00000000-0000-0000-0000-000000000000"}::uuid
      `);
      return Number((r.rows[0] as any)?.n ?? 0) === 0;
    });
  } catch {
    // Can't tell — keep the object. Retaining a stale object is cheap; deleting
    // one another row still needs is not recoverable.
    return false;
  }
}

/**
 * Reap rows stuck in `parsing` — if the worker died mid-parse (e.g. OOM on a
 * huge file), nothing resets the row and the UI poll spins forever. Mark them
 * failed after 20 min. Never auto-retried (a half-applied import is upsert-safe
 * but re-running a giant file just risks another OOM — the user re-uploads).
 */
async function reapStuckParsing(): Promise<number> {
  // Is anything actually moving through the queue right now? Concurrency is 1,
  // so a legitimate backlog can sit at 'uploaded' for a long time — far past any
  // fixed timeout. Reaping on age alone marked those queued-but-waiting rows
  // "the worker was busy or restarting", which was both wrong and alarming.
  // Only declare a queued row lost when the queue itself is genuinely empty.
  let queueBusy = false;
  try {
    const q = Q.rtaImport();
    const counts = await q.getJobCounts("wait", "active", "delayed", "paused");
    queueBusy = (counts.wait ?? 0) + (counts.active ?? 0) + (counts.delayed ?? 0) + (counts.paused ?? 0) > 0;
  } catch {
    // Can't read the queue → assume busy and reap nothing. A row left spinning
    // is recoverable; a wrongly-failed row confuses the operator.
    queueBusy = true;
  }

  const reaped = await withSystem(async (tx) => {
    // (1) Parse started but never finished (worker died/OOM mid-parse).
    // (2) Enqueued but no job exists to run it — only when the queue is idle.
    // The reason is WRITTEN, not kept-if-blank: every forwarded file already
    // carries the provenance remark "Auto-imported from forwarded email …", so
    // COALESCE kept that and a reaped file read as if nothing had gone wrong.
    // The provenance is kept after the reason. A parse is only declared dead
    // past the job's own time limit — at 60 minutes a big since-inception file
    // was failed here while it was still importing (the limit is 180).
    const parseLimitMin = Math.round(JOB_TIMEOUT_MS / 60_000) + 15;
    const rows = await tx.execute(sql`
      UPDATE rta_file_imports
      SET status = 'failed', parsed_at = COALESCE(parsed_at, now()),
          remarks = left(
            CASE WHEN status = 'parsing'
                 THEN 'Import did not finish — the worker restarted or the file ran past the time limit. It is retried automatically (up to 3 times) unless the file is very large.'
                 ELSE 'Import never started — the queue lost the job. It is retried automatically (up to 3 times) unless the file is very large.' END
            || COALESCE(' · ' || NULLIF(remarks, ''), ''), 1000)
      WHERE (
        (status = 'parsing' AND parsed_at IS NOT NULL AND parsed_at < now() - make_interval(mins => ${parseLimitMin}::int))
        ${queueBusy ? sql`` : sql`OR (status IN ('uploaded', 'queued') AND created_at < now() - interval '20 minutes')`}
      )
      RETURNING id
    `);
    return rows.rows.length;
  });
  return reaped;
}

/**
 * Rich master/holdings import (the /dashboard/imports/rta importer). Unlike the
 * feed processor above, this resolves real AMC + scheme names and CREATES the
 * full client book (investors + folios + families) via importRtaFolios — and it
 * supports a dry-run preview. Heavy CAMS R9 (.xls ~50 MB) parsing runs here in
 * the isolated worker (concurrency 1) instead of the web request. Returns the
 * summary as the job's return value so the UI can poll for it.
 */
export type RichImportJob = {
  mode: "rich";
  tenantId: string;
  key: string;
  filename: string;
  /** @deprecated single-password shape — still honoured, superseded by `passwords`. */
  password?: string;
  /** Every saved password for this source, tried in order until one opens the archive. */
  passwords?: string[];
  /** A person typed `password` for this upload and asked for it to be kept when it proves right. */
  rememberPassword?: boolean;
  /**
   * More passwords typed for this upload (the bulk uploader takes several, one per line). Tried after the saved
   * ones; with `rememberPassword`, whichever of them (or `password`) actually opens the archive is kept.
   */
  typedPasswords?: string[];
  rta: string;
  reportType: string;
  dryRun: boolean;
  assignToMe: boolean;
  userId: string;
  branchId?: string | null;
  roles: string[];
  /** When set, this is the UNIFIED importer flow: update this rta_file_imports
   *  row with the outcome (so it shows on the /dashboard/rta-imports dashboard),
   *  and the dialog polls the row. When absent, it's the standalone job-poll flow. */
  importId?: string;
};

export type RichImportResult = {
  ok: boolean;
  error?: string;
  /** True when the file simply is not this firm's (wrong-password archive). */
  notOurs?: boolean;
  source?: string;
  reportType?: string;
  totalRows?: number;
  missingPan?: number;
  summary?: RtaImportSummary;
};

/** Progress payload the UI polls for (via job.progress on import-status). */
export type RichImportProgress = { phase: string; pct: number; done?: number; total?: number };

async function computeRichImport(
  job: RichImportJob,
  report?: (p: RichImportProgress) => void
): Promise<RichImportResult> {
  const ctx = { userId: job.userId, branchId: job.branchId ?? undefined, roles: job.roles };

  report?.({ phase: "Reading file", pct: 4 });
  let buf = await getObjectBytes(job.key);
  if (buf.length === 0) return { ok: false, error: "empty upload — no file received" };
  if (buf.length > 80 * 1024 * 1024) return { ok: false, error: "file too large (max 80 MB)" };

  // Unzip password-protected RTA mailbacks to their inner file.
  let data: Uint8Array = new Uint8Array(buf);
  let innerName = job.filename;
  const isZip = buf.length > 1 && buf[0] === 0x50 && buf[1] === 0x4b;
  if (isZip) {
    const passwords = candidatePasswords(job);
    const opened = await openWithAnyPassword(buf, passwords);
    if (!opened.ok) {
      const verdict = classifyUnzipFailure(opened.error, opened.triedCount, passwords.length > 0, await describeZip(new Uint8Array(buf)));
      return { ok: false, notOurs: verdict.rejected, error: verdict.message };
    }
    await rememberTypedPassword(job, (job as any).rta, opened.usedPassword, opened.usedExact);
    data = opened.data;
    innerName = opened.filename;
  }
  buf = Buffer.alloc(0); // free the original before the heavy parse

  if (isEncryptedOffice(data)) {
    const passwords = candidatePasswords(job);
    const opened = await openEncryptedOffice(data, passwords);
    if (!opened.ok) return { ok: false, notOurs: true, error: encryptedOfficeMessage(opened.triedCount) };
    await rememberTypedPassword(job, (job as any).rta, opened.usedPassword);
    data = new Uint8Array(opened.data);
  }

  report?.({ phase: "Parsing file", pct: 8 });
  // Binary Excel (CAMS R9 .xls) via SheetJS; anything else as latin-1 CSV.
  const parsed = isSpreadsheet(data, innerName)
    ? parseRtaRows(readSpreadsheetToRows(data))
    : parseRtaCsv(new TextDecoder("latin1").decode(data));

  if (parsed.source === "unknown" || parsed.folios.length === 0) {
    return {
      ok: false,
      error: parsed.warnings[0] ?? "Unrecognised RTA file — header did not match a known report.",
      source: parsed.source,
      reportType: parsed.reportType,
      totalRows: parsed.totalRows,
    };
  }
  if (job.rta && parsed.source !== job.rta) {
    return { ok: false, error: `You selected ${job.rta.toUpperCase()}, but this file looks like ${parsed.source.toUpperCase()} ${parsed.reportType}. Pick the matching RTA, or the right file.` };
  }
  if (job.reportType && parsed.reportType && job.reportType !== parsed.reportType) {
    return { ok: false, error: `You selected file type ${job.reportType}, but this file is ${parsed.reportType}. Pick the matching file type.` };
  }

  const { loadTenantLicense } = await import("@/lib/auth/license");
  const license = await loadTenantLicense(job.tenantId, undefined);
  report?.({ phase: "Importing records", pct: 15, total: parsed.totalRows });
  const summary = await withTenant(
    job.tenantId,
    (tx) =>
      importRtaFolios(tx as any, job.tenantId, parsed.folios, {
        dryRun: job.dryRun,
        assignRmId: job.assignToMe ? job.userId : null,
        reportType: parsed.reportType,
        kind: parsed.kind === "holdings" ? "holdings" : parsed.kind === "full" ? "full" : "master",
        quotaCap: license.maxInvestors,
        // Clients fill 15→40%, folios 40→85% of the bar; the UI derives the ETA.
        onProgress: (phase, done, total) => {
          const frac = done / Math.max(1, total);
          const pct =
            phase === "clients"
              ? 15 + Math.round(25 * frac)
              : 40 + Math.round(45 * frac);
          report?.({
            phase: phase === "clients" ? "Importing clients" : "Importing folios",
            pct,
            done,
            total,
          });
        },
      }),
    ctx
  );

  // After a REAL import, revalue folios + roll holdings up to investors.aum so
  // the profile headlines/AUM reflect the freshly-created book immediately.
  if (!job.dryRun) {
    report?.({ phase: "Finalizing valuations", pct: 88 });
    try {
      const { revalueAllFolios, recomputeCombinedAum } = await import("@/lib/finance/aum-persist");
      await withTenant(
        job.tenantId,
        async (tx) => {
          await revalueAllFolios(tx);
          await recomputeCombinedAum(tx);
        },
        ctx
      );
    } catch (err) {
      captureError("[rta-import] post-import AUM rollup failed", err, { tenantId: job.tenantId });
    }
  }

  return {
    ok: true,
    source: parsed.source,
    reportType: parsed.reportType,
    totalRows: parsed.totalRows,
    missingPan: parsed.missingPan,
    summary,
  };
}

/**
 * Run a rich import. In the UNIFIED flow (job.importId set) it also writes the
 * outcome onto the rta_file_imports row so it appears on the dashboard and the
 * upload dialog's poll resolves. Always returns the result (used by the
 * standalone job-poll flow).
 */
export async function runRichImportJob(
  job: RichImportJob,
  report?: (p: RichImportProgress) => void
): Promise<RichImportResult> {
  // Capture ANY throw (parse error, DB error, quota throw, transient failure)
  // so the rta_file_imports row is marked failed with the REAL reason here —
  // instead of being left in `parsing` for the 20-min reaper to fail with the
  // generic "worker was busy or restarting" message (which masks the cause and
  // makes a master import look perpetually stuck). This mirrors the feed path's
  // try/catch in runRtaImportJob.
  let result: RichImportResult;
  try {
    result = await computeRichImport(job, report);
  } catch (e: any) {
    captureError("[rta-import] rich import threw", e, { tenantId: job.tenantId, importId: job.importId });
    result = { ok: false, error: e?.message ? `Import failed: ${e.message}` : "Import failed unexpectedly." };
  }
  if (job.importId) {
    const ctx = { userId: job.userId, branchId: job.branchId ?? undefined, roles: job.roles };
    await withTenant(
      job.tenantId,
      async (tx) => {
        if (!result.ok) {
          // "Not ours" is a routine no-op, not a failure the operator must act on.
          const status = result.notOurs ? "rejected" : "failed";
          await tx.execute(sql`
            UPDATE rta_file_imports SET status = ${status}, parsed_at = now(),
              remarks = ${(result.error ?? "import failed").slice(0, 1000)}
            WHERE id = ${job.importId}::uuid
          `);
          return;
        }
        const s = result.summary;
        const imported = (s?.folios.created ?? 0) + (s?.folios.updated ?? 0);
        const skipped = s?.folios.skippedNoPan ?? 0;
        const total = s?.folios.total ?? 0;
        const status = imported === 0 ? "failed" : skipped > 0 ? "partial" : "completed";
        const remarks = s
          ? `${s.investors.created} new + ${s.investors.updated} updated clients · ${s.folios.total} folios · ${s.amcs.length} AMCs`
          : null;
        await tx.execute(sql`
          UPDATE rta_file_imports SET status = ${status}, parsed_at = now(),
            rows_total = ${total}, rows_imported = ${imported}, rows_skipped = ${skipped}, rows_failed = 0,
            remarks = ${remarks},
            summary = ${s ? JSON.stringify(s) : null}::jsonb
          WHERE id = ${job.importId}::uuid
        `);
      },
      ctx
    );
  }
  return result;
}

/**
 * Re-try every archive we previously gave up on, using the firm's CURRENT
 * password list.
 *
 * A `rejected` row means "no saved password opened this archive". That is the
 * normal outcome for another platform's report arriving at the same address —
 * but it is ALSO what a firm's own files look like before they have entered the
 * password for that ARN's mailback subscription. Since the source file is kept
 * on failure (see the purge note in the worker below), adding the missing
 * password can recover the whole backlog — but only if something goes back and
 * re-tries it. Without this, a firm fixes their password and still sees months
 * of "not ours" rows, because nothing ever revisits them.
 *
 * Only files that ACTUALLY OPEN are re-queued; anything still locked is left
 * `rejected` and counted, so a rescan can never spam the import dashboard with
 * files that belong to somebody else.
 */
export type RtaRescanJob = {
  mode: "rescan";
  tenantId: string;
  source: RtaSource;
  /**
   * Passwords a PERSON typed to try on every refused file (Files refused → "Try passwords"): ones the firm
   * does not hold — or retired long ago and no longer remembers. Tried together with the saved and retired ones.
   */
  extraPasswords?: string[];
  /** Keep each extra password that opened at least one file, with the firm's saved ones. */
  keep?: boolean;
  /** Who asked: told, in the bell, how it went. Never told a password. */
  notifyUserId?: string;
};

/**
 * Bound the work a single rescan does — a busy shared address holds thousands,
 * and the rescan runs in the import queue, so every firm waits behind it.
 */
const RESCAN_MAX_FILES = 300;
const RESCAN_MAX_FILES_TYPED = 1000;
const SYSTEM_USER = "00000000-0000-0000-0000-000000000000";

export async function runRejectedRescanJob(
  job: RtaRescanJob
): Promise<{ requeued: number; stillLocked: number; scanned: number; opened: number }> {
  const cfg = await withTenant(job.tenantId, async (tx) => getMailbackPasswords(tx, job.tenantId));
  // Every saved password, not just the ones saved under this registrar: a
  // password saved under KFintech can be the one a firm's CAMS reports open
  // with, so a new password of either kind is retried on every locked archive.
  // Retired ones come last (passwordsToTry), then anything a person typed for this run.
  const extras = [...new Set((job.extraPasswords ?? []).filter((p) => p && p.trim()))];
  const passwords = [...new Set([...passwordsToTry(cfg, job.source), ...extras])];
  if (!passwords.length) return { requeued: 0, stillLocked: 0, scanned: 0, opened: 0 };
  // A person-started run reads further back than the nightly one (their whole backlog), newest first.
  const limit = extras.length ? RESCAN_MAX_FILES_TYPED : RESCAN_MAX_FILES;

  // NEWEST first. Oldest-first re-read the same 1,000 old archives on every
  // rescan of a busy shared address — files that stay locked stay rejected —
  // so a firm's recent files were never reached. And `failed` archives that
  // failed on the PASSWORD are included: one that arrived before any password
  // was saved is marked failed, not rejected, and saving the first password
  // never recovered it.
  const rows = await withTenant(job.tenantId, async (tx) => {
    const r = await tx.execute(sql`
      SELECT id, status, remarks, source, kind, file_name, file_key
      FROM rta_file_imports
      WHERE deleted_at IS NULL
        AND tenant_id = ${job.tenantId}::uuid
        AND (status = 'rejected'
             OR (status = 'failed' AND (remarks ILIKE '%password%' OR remarks ILIKE 'Could not open the zip%'
                                        OR remarks ILIKE 'The file has % data lines but none could be read%')))
        AND file_key IS NOT NULL
      ORDER BY created_at DESC
      LIMIT ${limit}`);
    return r.rows as Array<{ id: string; status: string; remarks: string | null; source: RtaSource; kind: RtaFileKind; file_name: string; file_key: string }>;
  });

  let requeued = 0;
  let stillLocked = 0;
  // Typed passwords that opened a file, and the registrar of the first file each opened.
  const openedBy = new Map<string, RtaSource>();
  const noteOpened = (used: string | undefined, source: RtaSource) => {
    if (used && extras.includes(used) && !openedBy.has(used)) openedBy.set(used, source);
  };

  for (const r of rows) {
    let buf: Buffer;
    try {
      buf = await getObjectBytes(r.file_key);
    } catch {
      continue; // object already purged — nothing to retry
    }
    // ZIPs carry a password, and so can an Excel file (an encrypted workbook);
    // link-downloaded CSVs arrive in the clear.
    const isZip = buf.length > 1 && buf[0] === 0x50 && buf[1] === 0x4b;
    if (isZip) {
      const o = await openWithAnyPassword(buf, passwords);
      if (!o.ok) {
        stillLocked++;
        continue;
      }
      noteOpened(o.usedPassword, r.source);
    }
    if (!isZip) {
      const encrypted = isEncryptedOffice(buf);
      const eo = encrypted ? await openEncryptedOffice(buf, passwords) : null;
      if (eo && eo.ok) noteOpened(eo.usedPassword, r.source);
      if (encrypted && eo && !eo.ok) {
        stillLocked++;
        // A row filed under the OLD wording ("layout not recognised") says the wrong thing about
        // a locked workbook: say what it is, so nobody hunts a parser problem.
        if (r.status === "failed" && /none could be read/i.test(r.remarks ?? "")) {
          await withTenant(job.tenantId, async (tx) => {
            await tx.execute(sql`
              UPDATE rta_file_imports
                 SET status = 'rejected', remarks = ${encryptedOfficeMessage(passwords.length)}
               WHERE id = ${r.id}::uuid`);
          });
        }
        continue;
      }
      // "Layout not recognised" on a file that is NOT locked is a real layout problem:
      // re-queueing it every night would only fail it again.
      if (!encrypted && r.status === "failed" && /none could be read/i.test(r.remarks ?? "")) continue;
    }

    // The worker treats `rejected`/`failed` as terminal and short-circuits, so
    // the row MUST be reset before the job is queued or it will be dropped.
    await withTenant(job.tenantId, async (tx) => {
      await tx.execute(sql`
        UPDATE rta_file_imports
        SET status = 'uploaded', parsed_at = NULL, errors = NULL,
            remarks = 'Re-queued: the saved passwords open it now'
        WHERE id = ${r.id}::uuid`);
    });

    await queueImport(r, job.tenantId, passwords);
    requeued++;
  }

  // A typed password that opened a file is kept (if asked), under the registrar of the file it opened.
  let kept = 0;
  if (job.keep && openedBy.size) {
    for (const [pw, src] of openedBy) {
      if (src !== "cams" && src !== "kfintech") continue;
      try {
        await withTenant(job.tenantId, async (tx) => {
          await appendMailbackPassword(tx, job.tenantId, src, { label: "Recovered from refused files", password: pw });
        });
        kept++;
      } catch (e) {
        captureError("[rta-import] could not keep a recovered ZIP password", e, { tenantId: job.tenantId });
      }
    }
  }

  console.log(
    `[rta-import] rescan ${job.tenantId}/${job.source}: ${requeued} re-queued, ${stillLocked} still locked, ${rows.length} scanned` +
      (extras.length ? `, ${extras.length} typed passwords tried, ${openedBy.size} opened files, ${kept} kept` : "")
  );

  if (job.notifyUserId && extras.length) {
    try {
      await withTenant(job.tenantId, async (tx) => {
        await createNotification(tx, {
          tenantId: job.tenantId,
          userId: job.notifyUserId!,
          kind: "rta.try_passwords",
          title: requeued ? `${requeued} refused file${requeued === 1 ? "" : "s"} opened and ${requeued === 1 ? "is" : "are"} importing` : "No refused file opened with those passwords",
          body:
            `Tried ${extras.length} password${extras.length === 1 ? "" : "s"} on ${rows.length} refused file${rows.length === 1 ? "" : "s"}: ` +
            `${requeued} opened and ${requeued === 1 ? "was" : "were"} queued for import, ${stillLocked} still locked.` +
            (openedBy.size ? ` ${openedBy.size} of the passwords you typed opened files${job.keep ? `; ${kept} kept for the automatic imports` : ""}.` : "") +
            (stillLocked ? " A still-locked file was made with a password that is not on any list — ask whoever created that request in the registrar's portal." : ""),
          linkUrl: "/dashboard/rta-imports",
          severity: requeued ? "success" : "warning",
        });
      });
    } catch (e) {
      captureError("[rta-import] could not notify about the password run", e, { tenantId: job.tenantId });
    }
  }
  return { requeued, stillLocked, scanned: rows.length, opened: openedBy.size };
}

/** Queue a rescan of a firm's rejected archives for one registrar. */
export async function enqueueRejectedRescan(
  tenantId: string,
  source: RtaSource,
  opts: { jobId?: string; extraPasswords?: string[]; keep?: boolean; notifyUserId?: string } = {},
): Promise<void> {
  const byPerson = !!opts.extraPasswords?.length;
  await Q.rtaImport().add(
    "rescan",
    {
      mode: "rescan", tenantId, source,
      ...(byPerson ? { extraPasswords: opts.extraPasswords, keep: opts.keep === true, notifyUserId: opts.notifyUserId } : {}),
    } satisfies RtaRescanJob,
    {
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: { age: 3600 },
      // A person waiting on this goes ahead of the automatic imports; the nightly sweeps stay in the background.
      ...(byPerson ? {} : { priority: RTA_BACKGROUND_PRIORITY }),
      // One waiting rescan per firm (BullMQ ignores an add whose jobId is queued).
      ...(opts.jobId ? { jobId: opts.jobId } : {}),
    }
  );
}

/**
 * Queue a rescan of the rejected ZIPs of every firm that has any, whatever
 * password change happened or not. A rescan used to run only when someone SAVED a
 * password, so files refused by an older opener (a password saved without its
 * trailing space, a ZipCrypto archive zip.js refused over its header byte) stayed
 * "rejected" for ever although the saved passwords open them now. It is safe to
 * repeat: only archives that actually open are re-queued, the rest are left
 * `rejected` and counted. One job per firm — it reads the firm's saved passwords
 * for both registrars, so the source named here does not limit it.
 */
export async function enqueueRescansForAllFirms(): Promise<{ firms: number }> {
  const tenants = await withSystem(async (tx) => {
    const r = await tx.execute(sql`
      SELECT DISTINCT tenant_id FROM rta_file_imports
       WHERE deleted_at IS NULL AND file_key IS NOT NULL
         AND created_at > now() - interval '60 days'
         AND (status = 'rejected'
              OR (status = 'failed' AND (remarks ILIKE '%password%' OR remarks ILIKE 'Could not open the zip%'
                                         OR remarks ILIKE 'The file has % data lines but none could be read%')))`);
    return (r.rows as Array<{ tenant_id: string }>).map((x) => String(x.tenant_id));
  });
  for (const t of tenants) await enqueueRejectedRescan(t, "cams", { jobId: `rta-rescan-${t}` });
  return { firms: tenants.length };
}

/**
 * Re-run files that imported only partly — or not at all — for a reason that
 * resolves itself: "folio not found — import the folio master first", "not in
 * client master", or a worker that died mid-file. Nothing used to revisit them,
 * so those rows were lost for good (comments here and in importSucceeded said
 * "re-running the feed picks them up"; nothing ever re-ran it).
 *
 * Safe by construction:
 *  - event files (transactions, SIP rejections) upsert on their own keys, so a
 *    re-run only adds what was missing;
 *  - SNAPSHOT files (SIP register, AUM statement, mandate status) are re-run
 *    only when no newer file of the same report has imported since, so an old
 *    register can never overwrite a newer one;
 *  - at most 3 re-runs per file, only files kept in storage, never a file over
 *    20 MB, newest 40 per firm per run.
 */
/** How long the source file of a COMPLETED import stays downloadable on the RTA File Imports page. */
const KEEP_COMPLETED_DAYS = Math.max(1, Number(process.env.RTA_KEEP_COMPLETED_DAYS ?? 14));

/**
 * Remove the source files of completed imports older than the keep window, and blank their
 * `file_key` (the column is NOT NULL, so '' means "no file") so the page stops offering a download that no longer exists. An object that another
 * live row still needs (a mail forwarded from several mailboxes shares one object) is kept until
 * every row using it is past the window.
 */
export async function sweepKeptCompletedFiles(): Promise<number> {
  const days = KEEP_COMPLETED_DAYS;
  const rows = await withSystem(async (tx) => {
    const r = await tx.execute(sql`
      SELECT DISTINCT file_key FROM rta_file_imports
       WHERE status = 'completed' AND file_key IS NOT NULL AND file_key <> ''
         AND parsed_at < now() - make_interval(days => ${days}::int)
       LIMIT 500`);
    return (r.rows as Array<{ file_key: string }>).map((x) => x.file_key);
  });
  let removed = 0;
  for (const key of rows) {
    const stillNeeded = await withSystem(async (tx) => {
      const r = await tx.execute(sql`
        SELECT count(*)::int AS n FROM rta_file_imports
         WHERE file_key = ${key} AND deleted_at IS NULL
           AND NOT (status = 'completed' AND parsed_at < now() - make_interval(days => ${days}::int))`);
      return Number((r.rows[0] as { n: number })?.n ?? 0) > 0;
    });
    if (stillNeeded) continue;
    await deleteObject(key).catch(() => {});
    await withSystem(async (tx) => {
      await tx.execute(sql`UPDATE rta_file_imports SET file_key = '' WHERE file_key = ${key} AND status = 'completed'`);
    });
    removed++;
  }
  if (removed) console.log(`[rta-import] swept ${removed} kept source file(s) of completed imports older than ${days} days`);
  return removed;
}

export type RtaRerunJob = { mode: "rerun"; tenantId: string; reapplySip?: boolean };

const RERUN_MAX_FILES = 40;
/**
 * How many times one file is re-run automatically. Each nightly run counted, so three nights before the
 * folio master arrived used the budget up and the skipped rows never landed. A re-run is idempotent.
 */
const RERUN_MAX_TIMES = 10;
const RERUN_MAX_BYTES = 20 * 1024 * 1024;
const SNAPSHOT_KINDS = ["monthly_sip_book", "monthly_aum_statement", "nach_mandate_status", "folio_master_dump", "cas_holdings"];

export async function runRerunJob(job: RtaRerunJob): Promise<{ requeued: number }> {
  const cfg = await withTenant(job.tenantId, async (tx) => getMailbackPasswords(tx, job.tenantId));
  const rows = job.reapplySip ? await sipRegistersToReapply(job.tenantId) : await withTenant(job.tenantId, async (tx) => {
    const r = await tx.execute(sql`
      SELECT f.id, f.source, f.kind, f.file_name, f.file_key
        FROM rta_file_imports f
       WHERE f.tenant_id = ${job.tenantId}::uuid
         AND f.deleted_at IS NULL
         AND f.file_key IS NOT NULL
         AND f.status IN ('partial', 'failed')
         AND f.created_at > now() - interval '45 days'
         AND COALESCE(f.file_size_bytes, 0) < ${RERUN_MAX_BYTES}
         AND COALESCE((f.summary->>'reruns')::int, 0) < ${RERUN_MAX_TIMES}
         AND (f.errors::text ILIKE '%import the folio master first%'
              OR f.errors::text ILIKE '%not in client master%'
              OR f.errors::text ILIKE '%not linked to a client%'
              OR f.errors::text ILIKE '%could not be attached to a client%'
              OR f.remarks ILIKE 'Import did not finish%'
              OR f.remarks ILIKE 'Import never started%'
              OR f.remarks ILIKE 'Import stopped%')
         -- A SNAPSHOT (SIP register, AUM, mandates, masters) is not re-run once a newer file has taken its
         -- place, so an old state never overwrites a newer one. "Taken its place" means the newer file
         -- COMPLETED and placed about as many rows as this one holds. Any newer file of the same kind used
         -- to do it — a header-only file, another ARN's register, a partial one — and the older file's
         -- skipped rows (a SIP register uploaded before the folio master) stayed out for ever.
         AND (f.kind NOT IN (${sql.join(SNAPSHOT_KINDS.map((k) => sql`${k}`), sql`, `)})
              OR NOT EXISTS (
                SELECT 1 FROM rta_file_imports n
                 WHERE n.tenant_id = f.tenant_id AND n.source = f.source AND n.kind = f.kind
                   AND n.deleted_at IS NULL AND n.created_at > f.created_at
                   AND n.status = 'completed'
                   AND COALESCE(n.rows_imported, 0) > 0
                   AND COALESCE(n.rows_imported, 0) >= COALESCE(f.rows_total, 0) * 0.9))
       ORDER BY f.created_at DESC
       LIMIT ${RERUN_MAX_FILES}`);
    return r.rows as Array<{ id: string; source: RtaSource; kind: RtaFileKind; file_name: string; file_key: string }>;
  });

  let requeued = 0;
  // Oldest first: the query takes the newest files, but they are RE-RUN in the order they arrived, so
  // the newest snapshot is applied last and its state is the one that stays.
  rows.reverse();
  for (const r of rows) {
    await withTenant(job.tenantId, async (tx) => {
      await tx.execute(sql`
        UPDATE rta_file_imports
           SET status = 'uploaded', parsed_at = NULL,
               remarks = 'Re-run automatically — rows it could not place before may place now',
               summary = jsonb_set(COALESCE(summary, '{}'::jsonb), '{reruns}',
                                   to_jsonb(COALESCE((summary->>'reruns')::int, 0) + 1))
         WHERE id = ${r.id}::uuid`);
    });
    await queueImport(r, job.tenantId, passwordsToTry(cfg, r.source));
    requeued++;
  }
  if (requeued) console.log(`[rta-import] re-run ${job.tenantId}: ${requeued} file(s) re-queued`);
  return { requeued };
}

/**
 * SIP registers that already COMPLETED and whose file is still kept (14 days), newest sixty per firm (a daily
 * mailback sends one a day per registrar, so ten never reached the last FULL register). Re-applying
 * them gives every stored SIP the status the registrar's own file says (terminated / expired / cancelled, a past
 * cease or end date) without anyone re-uploading: the import used to ignore that, so the book kept counting
 * ended SIPs. Safe to repeat — the register upsert is idempotent and the newest file is applied last.
 */
async function sipRegistersToReapply(tenantId: string) {
  return withTenant(tenantId, async (tx) => {
    const r = await tx.execute(sql`
      SELECT f.id, f.source, f.kind, f.file_name, f.file_key
        FROM rta_file_imports f
       WHERE f.tenant_id = ${tenantId}::uuid AND f.deleted_at IS NULL AND f.file_key IS NOT NULL AND f.file_key <> ''
         AND f.kind = 'monthly_sip_book' AND f.status IN ('completed', 'partial')
         AND f.created_at > now() - interval '14 days'
         AND COALESCE(f.file_size_bytes, 0) < ${RERUN_MAX_BYTES}
       ORDER BY f.created_at DESC
       LIMIT 60`);
    return r.rows as Array<{ id: string; source: RtaSource; kind: RtaFileKind; file_name: string; file_key: string }>;
  });
}

/** Once (boot marker in workers/index.ts): queue the re-apply for every firm that has such a register. */
export async function enqueueSipReapplyForAllFirms(): Promise<{ firms: number }> {
  const tenants = await withSystem(async (tx) => {
    const r = await tx.execute(sql`
      SELECT DISTINCT tenant_id FROM rta_file_imports
       WHERE deleted_at IS NULL AND file_key IS NOT NULL AND file_key <> '' AND kind = 'monthly_sip_book'
         AND status IN ('completed', 'partial') AND created_at > now() - interval '14 days'`);
    return (r.rows as Array<{ tenant_id: string }>).map((x) => String(x.tenant_id));
  });
  for (const t of tenants) {
    await Q.rtaImport().add(
      "rerun",
      { mode: "rerun", tenantId: t, reapplySip: true } satisfies RtaRerunJob,
      { jobId: `rta-sip-reapply-${t}`, attempts: 1, removeOnComplete: true, removeOnFail: true, priority: RTA_BACKGROUND_PRIORITY },
    );
  }
  return { firms: tenants.length };
}

/**
 * Queue a re-run for a firm, collapsed: one waiting job per firm (BullMQ
 * ignores an add whose jobId is already queued), started after a pause so the
 * rest of the day's masters land first.
 */
export async function enqueueRerun(tenantId: string, delayMs = 15 * 60_000): Promise<void> {
  await Q.rtaImport().add(
    "rerun",
    { mode: "rerun", tenantId } satisfies RtaRerunJob,
    { jobId: `rta-rerun-${tenantId}`, delay: delayMs, attempts: 1, removeOnComplete: true, removeOnFail: true, priority: RTA_BACKGROUND_PRIORITY },
  );
}

/** Nightly: queue a re-run for every firm that has a file waiting for one. */
export async function enqueueRerunsForAllFirms(): Promise<{ firms: number }> {
  const tenants = await withSystem(async (tx) => {
    const r = await tx.execute(sql`
      SELECT DISTINCT tenant_id FROM rta_file_imports
       WHERE deleted_at IS NULL AND status IN ('partial', 'failed') AND file_key IS NOT NULL
         AND created_at > now() - interval '45 days'`);
    return (r.rows as Array<{ tenant_id: string }>).map((x) => String(x.tenant_id));
  });
  for (const t of tenants) await enqueueRerun(t, 0);
  // …and give every firm's password-refused ZIPs another try with the passwords it holds now.
  await enqueueRescansForAllFirms().catch((e) => captureError("[rta-import] nightly rescan enqueue failed", e));
  await sweepKeptCompletedFiles().catch((e) => captureError("[rta-import] sweep of kept source files failed", e));
  return { firms: tenants.length };
}

/**
 * Hard ceiling on one import job, in minutes. A since-inception CAMS WBR2 is a
 * 38 MB zip that expands to 326 MB and 512,916 rows, so this has to be generous
 * — it is a backstop against a WEDGED job, not a performance budget.
 */
const JOB_TIMEOUT_MS = Number(process.env.RTA_JOB_TIMEOUT_MIN ?? 180) * 60_000;

/**
 * Fail a job that has stopped making progress instead of holding the queue.
 *
 * With concurrency 1, one job that never settles is a total outage of imports
 * for every firm — which is exactly what happened: a job hung in an untimed S3
 * delete for fourteen hours while 140 files queued up behind it across four
 * tenants, and nothing surfaced it. BullMQ could not help: its stalled-job
 * detection only fires when the LOCK expires, and the worker was alive and
 * happily renewing it.
 *
 * The underlying promise cannot be cancelled, so the orphaned work may continue
 * in the background; that is acceptable because the import is upsert-idempotent
 * and the row is reaped separately. What matters is that the queue moves on.
 */
async function withJobTimeout<T>(label: string, fn: () => Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      fn(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${label} exceeded ${JOB_TIMEOUT_MS / 60_000} min and was abandoned so the queue can continue`)),
          JOB_TIMEOUT_MS
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function startRtaImportWorker() {
  // BullMQ workers need their own blocking connection (maxRetriesPerRequest:null).
  const connection = new IORedis(process.env.REDIS_URL ?? "redis://localhost:6379", {
    maxRetriesPerRequest: null,
  });

  const worker = new Worker(
    "rta.import",
    (job) => withJobTimeout(`[rta-import] job ${job.id}`, async () => {
      const localKey = (job.data as any)?.key as string | undefined;
      // Idempotency: if a worker restart left this job 'stalled' and BullMQ is
      // re-running it after the import already finished, do NOT reprocess — that
      // re-reads the already-deleted S3 object ("specified key does not exist")
      // and could clobber a completed import. Just clean up and return.
      if (await importAlreadyFinished(job.data as any)) {
        if (localKey) await deleteObject(localKey).catch(() => {});
        return;
      }
      try {
        // A rescan queues OTHER jobs rather than importing anything itself, so
        // it must be dispatched before the import paths (it carries no key).
        if ((job.data as any)?.mode === "rescan") {
          return await runRejectedRescanJob(job.data as RtaRescanJob);
        }
        if ((job.data as any)?.mode === "rerun") {
          return await runRerunJob(job.data as RtaRerunJob);
        }
        // Rich master/holdings import returns its summary (UI polls for it);
        // the feed import updates the rta_file_imports row and returns nothing.
        if ((job.data as any)?.mode === "rich") {
          // Forward live progress to BullMQ so /api/rta/import-status (and the UI
          // bar + ETA) can read it. updateProgress is fire-and-forget.
          const summary = await runRichImportJob(job.data as RichImportJob, (p) => {
            void job.updateProgress(p as any);
          });
          // The firm-wide passes below are whole-book scans. They used to run
          // after EVERY job — a rejected archive or a failed file included,
          // hundreds a day on a busy shared address. Only after real data now.
          if (summary.ok && !(job.data as RichImportJob).dryRun) {
            await matchBookedBusinessAfterImport((job.data as any)?.tenantId);
            await materialiseSipRejectionsAfterImport((job.data as any)?.tenantId);
            await inferKycFromHoldingsAfterImport((job.data as any)?.tenantId);
            await syncRtaJourneysAfterImport((job.data as any)?.tenantId);
            await retireEmptyPlaceholdersAfterImport((job.data as any)?.tenantId);
            await restoreTrashedHoldersAfterImport((job.data as any)?.tenantId);
            await reactivateReturningClientsAfterImport((job.data as any)?.tenantId);
            await warnIfOverClientLimitAfterImport((job.data as any)?.tenantId);
            // A client master just landed: files that skipped rows for want
            // of it can place them now.
            await enqueueRerun((job.data as any)?.tenantId).catch(() => {});
          }
          return summary;
        }
        await runRtaImportJob(job.data as RtaImportJob);
        if (!(await importLanded((job.data as RtaImportJob).importId))) return;
        const landedKind = (job.data as RtaImportJob).kind;
        if (landedKind === "folio_master_dump" || landedKind === "cas_holdings") {
          await enqueueRerun((job.data as RtaImportJob).tenantId).catch(() => {});
        }
        // New RTA rows can confirm or reject business the team booked
        // (lib/business/rta-match.ts). Best effort — never fails the import.
        await matchBookedBusinessAfterImport((job.data as RtaImportJob).tenantId);
        // …and give every bounced SIP instalment its row on the SIP Rejections page.
        await materialiseSipRejectionsAfterImport((job.data as RtaImportJob).tenantId);
        // …and a client the registrar shows holding units is at least KYC-registered (lib/kyc/holder-inference.ts).
        await inferKycFromHoldingsAfterImport((job.data as RtaImportJob).tenantId);
        // …and settle clients whose physical forms are with the RTA (lib/blueprints/rta-route.ts).
        await syncRtaJourneysAfterImport((job.data as RtaImportJob).tenantId);
        // …and retire PAN-less placeholders the import left holding nothing
        // (lib/rta/placeholder-sweep.ts), so nobody shows twice in the list.
        await retireEmptyPlaceholdersAfterImport((job.data as RtaImportJob).tenantId);
        // …and bring back anyone in the Trash the registrar says still holds money
        // (lib/investors/holds-money.ts).
        await restoreTrashedHoldersAfterImport((job.data as RtaImportJob).tenantId);
        // …and a dormant / exited client who invested again is Active again
        // (lib/investors/client-return.ts).
        await reactivateReturningClientsAfterImport((job.data as RtaImportJob).tenantId);
        // …and a firm the registrar has taken past its plan's client limit is told
        // (never cut short — lib/billing/client-limit.ts).
        await warnIfOverClientLimitAfterImport((job.data as RtaImportJob).tenantId);
      } finally {
        // Purge the source file ONLY once it has actually been imported.
        //
        // This used to purge on success OR failure, which quietly made every
        // failure permanent: the commonest failure is a wrong ZIP password, and
        // deleting the file means fixing the password can never recover it — the
        // firm has to re-request the report from the registrar. Keeping the file
        // on failure makes a credential fix a genuine retry.
        //
        // Status is re-read rather than inferred from "didn't throw", because the
        // import records its own failure in the row and returns normally.
        //
        // ...and only once no OTHER live import row still points at the same
        // object. One registrar mail forwarded from several mailboxes produces
        // several rows sharing one file_key; the first to finish used to delete
        // the object out from under its siblings, which then failed with "The
        // specified key does not exist" and were recorded as genuine failures.
        // A COMPLETED import's file is no longer deleted here: it is kept for RTA_KEEP_COMPLETED_DAYS
        // (default 14) so the person can download the whole file from the page, then removed by the
        // nightly sweep (sweepKeptCompletedFiles).
        void importSucceeded; // kept for the sweep's callers / tests
        void isLastLiveClaimOnObject;
        void localKey;
      }
    }),
    {
      connection,
      concurrency: 1, // one heavy parse at a time — bounds peak memory
      // Parsing a 300 MB report blocks the event loop for longer than BullMQ's
      // default 30 s lock, so the lock could not be renewed, the job was judged
      // stalled and re-run while the first run was still going (or failed as
      // "stalled more than allowable limit"). Five minutes covers a long
      // synchronous step; a worker that really died is still noticed.
      lockDuration: 5 * 60_000,
    }
  );

  worker.on("failed", (job, err) => {
    const importId = (job?.data as RtaImportJob)?.importId;
    captureError("[rta-import] job failed", err, { importId });
    // A job that threw or ran past its time limit leaves its row in `parsing`;
    // record why now instead of waiting for the reaper's generic note.
    if (importId) {
      void withSystem(async (tx) => {
        await tx.execute(sql`
          UPDATE rta_file_imports
             SET status = 'failed', parsed_at = now(),
                 remarks = left(${sanitizeText(`Import stopped: ${err?.message ?? "unknown error"}`)} || COALESCE(' · ' || NULLIF(remarks, ''), ''), 1000)
           WHERE id = ${importId}::uuid AND status IN ('parsing', 'uploaded')`);
      }).catch(() => {});
    }
  });

  // Stuck-row reaper, every 5 minutes.
  const reapHandle = setInterval(async () => {
    try {
      const n = await reapStuckParsing();
      if (n > 0) console.log(`[rta-import] reaped ${n} stuck parsing row(s)`);
    } catch (err) {
      captureError("[rta-import] reaper error", err);
    }
  }, 5 * 60 * 1000);
  reapHandle.unref?.();

  console.log("[rta-import] worker started (concurrency=1, reaper=5m)");
  return () => {
    clearInterval(reapHandle);
    void worker.close();
    void connection.quit();
  };
}
