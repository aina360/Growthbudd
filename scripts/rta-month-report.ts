/**
 * Month report of every firm's RTA (CAMS / KFintech) files — read-only.
 *
 *   docker exec app-worker-1 npx tsx scripts/rta-month-report.ts                 # last calendar month (India)
 *   docker exec app-worker-1 npx tsx scripts/rta-month-report.ts --month 2026-11
 *   docker exec app-worker-1 npx tsx scripts/rta-month-report.ts --from 2026-11-01 --to 2026-11-30
 *   docker exec app-worker-1 npx tsx scripts/rta-month-report.ts --firm "Khushi"  # one firm (name contains)
 *
 * For each firm: every file that reached the CRM in the period, split into
 *   IMPORTED      completed, with the rows it brought in
 *   PARTIAL       some rows in, some left out / failed
 *   NOT IMPORTED  rejected / failed / never processed — with the reason (wrong ZIP password,
 *                 duplicate, unreadable layout …)
 * plus attachments the mailbox poller saw but never made an import of (report not recognised).
 *
 * Each row carries a REQUEST ID: the CAMS "Query Ref + report" (233774790 R9) read from the file
 * names, the registrar's report code (MFSD201 …) and any reference number in the name.
 *
 * Output: a printed summary per firm, and ONE Excel workbook (a Summary sheet + one sheet per firm)
 * uploaded to the CRM's file store, with a download link printed (valid 24 h). The CSV of every row
 * is printed too if the upload is not possible. Nothing is changed. No password is read or printed.
 */
export {}; // a module, so `main` does not collide with the other scripts' global `main`
process.env.ALLOW_SYSTEM_TX ||= "1";

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

type Entry = {
  firm: string;
  received: string; // IST
  source: string;
  kind: string;
  result: "IMPORTED" | "PARTIAL" | "NOT IMPORTED" | "NOT RECOGNISED (mail)";
  status: string;
  rowsImported: number | null;
  rowsTotal: number | null;
  rowsSkipped: number | null;
  rowsFailed: number | null;
  requestId: string;
  reportCode: string;
  fileName: string;
  why: string;
  importId: string;
};

const istParts = (d: Date) => {
  const t = new Date(d.getTime() + 5.5 * 3600 * 1000);
  return t;
};
const istText = (v: string | Date | null) => {
  if (!v) return "";
  const t = istParts(new Date(v));
  return t.toISOString().replace("T", " ").slice(0, 16);
};

function periodFromArgs(): { from: string; toExclusive: string; label: string } {
  const month = arg("month");
  const f = arg("from");
  const t = arg("to");
  const ymd = (y: number, m: number, d: number) =>
    `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  if (f && t) {
    const end = new Date(`${t}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    return { from: f, toExclusive: end.toISOString().slice(0, 10), label: `${f} to ${t}` };
  }
  let y: number;
  let m: number;
  if (month && /^\d{4}-\d{2}$/.test(month)) {
    y = Number(month.slice(0, 4));
    m = Number(month.slice(5, 7));
  } else {
    const now = istParts(new Date());
    y = now.getUTCFullYear();
    m = now.getUTCMonth(); // 0-based current month → previous month is m (1-based)
    if (m === 0) {
      y -= 1;
      m = 12;
    }
  }
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return { from: ymd(y, m, 1), toExclusive: ymd(ny, nm, 1), label: `${ymd(y, m, 1).slice(0, 7)}` };
}

/** "233774790 R9" from file names / remarks; plus any other reference-looking numbers. */
function requestIdOf(
  fileName: string,
  remarks: string | null,
  camsRequestFromNames: (n: string[]) => { queryRef: string; report: string }[]
): { requestId: string; reportCode: string } {
  const ids: string[] = [];
  const fromName = camsRequestFromNames([fileName]);
  for (const r of fromName) ids.push(`${r.queryRef} ${r.report}`);
  // the refusal remark names the request(s) found INSIDE a zip: "CAMS request 233774790 (R9), 1 (R2)"
  const rm = remarks?.match(/CAMS request ([^\n]*?)(?:\.|$| This file)/);
  if (rm) {
    for (const m of rm[1].matchAll(/(\d{7,12}) \((R\d{1,3})\)/g)) {
      const id = `${m[1]} ${m[2]}`;
      if (!ids.includes(id)) ids.push(id);
    }
  }
  const code = (fileName.match(/MFSD\s?-?\d{3}/i)?.[0] ?? fileName.match(/(?:^|[_\-\s.])(R\d{1,3}C?)(?=[_\-\s.]|$)/i)?.[1] ?? "").toUpperCase().replace(/[\s-]/g, "");
  if (ids.length === 0) {
    // KFintech: the registrar's own reference is a long number in the name (e.g. MFSD201_<ref>_<date>.zip)
    const nums = [...fileName.matchAll(/(?:^|[_\-\s.])(\d{6,14})(?=[_\-\s.]|$)/g)].map((m) => m[1]);
    if (nums.length) ids.push(nums[0]);
  }
  return { requestId: ids.join(", "), reportCode: code };
}

function whyOf(status: string, remarks: string | null): string {
  if (!remarks) return status === "uploaded" || status === "parsing" ? "waiting in the import queue / stuck" : "";
  const r = remarks.replace(/\s+/g, " ").trim();
  if (/another password|none of the \d+ different passwords|password/i.test(r) && /not opened|rejected|password/i.test(r))
    return `WRONG ZIP PASSWORD — ${r.slice(0, 200)}`;
  if (/already imported|duplicate/i.test(r)) return `DUPLICATE — ${r.slice(0, 160)}`;
  return r.slice(0, 220);
}

async function main() {
  const { withSystem } = await import("../src/db/client");
  const { sql } = await import("drizzle-orm");
  const { camsRequestFromNames } = await import("../src/lib/rta/unzip");
  const XLSX = await import("xlsx");

  const { from, toExclusive, label } = periodFromArgs();
  const firmFilter = arg("firm")?.toLowerCase();
  console.log(`RTA month report · ${label} (India time: ${from} up to, not incl., ${toExclusive})\n`);

  const data = await withSystem(async (tx) => {
    const imports = (
      await tx.execute(sql`
        SELECT i.id, i.tenant_id, t.display_name AS firm, i.source, i.kind, i.status, i.file_name, i.remarks,
               i.rows_total, i.rows_imported, i.rows_skipped, i.rows_failed, i.created_at
        FROM rta_file_imports i
        JOIN tenants t ON t.id = i.tenant_id
        WHERE i.deleted_at IS NULL
          AND (i.created_at AT TIME ZONE 'Asia/Kolkata') >= ${from}::timestamp
          AND (i.created_at AT TIME ZONE 'Asia/Kolkata') <  ${toExclusive}::timestamp
        ORDER BY t.display_name, i.created_at`)
    ).rows as any[];

    const unrecognised = (
      await tx.execute(sql`
        SELECT m.tenant_id, t.display_name AS firm, m.received_at, m.subject, m.reason AS mail_reason,
               a ->> 'filename' AS filename, a ->> 'source' AS source, a ->> 'kind' AS kind,
               a ->> 'outcome' AS outcome, a ->> 'reason' AS reason
        FROM rta_inbound_messages m
        JOIN tenants t ON t.id = m.tenant_id
        CROSS JOIN LATERAL jsonb_array_elements(COALESCE(m.attachments, '[]'::jsonb)) AS a
        WHERE (m.received_at AT TIME ZONE 'Asia/Kolkata') >= ${from}::timestamp
          AND (m.received_at AT TIME ZONE 'Asia/Kolkata') <  ${toExclusive}::timestamp
          AND (a ->> 'outcome') IN ('unrecognised', 'error')
        ORDER BY t.display_name, m.received_at`)
    ).rows as any[];

    return { imports, unrecognised };
  });

  const byFirm = new Map<string, Entry[]>();
  const push = (e: Entry) => {
    if (firmFilter && !e.firm.toLowerCase().includes(firmFilter)) return;
    const a = byFirm.get(e.firm) ?? [];
    a.push(e);
    byFirm.set(e.firm, a);
  };

  for (const r of data.imports) {
    const status = String(r.status);
    const result: Entry["result"] =
      status === "completed" ? "IMPORTED" : status === "partial" ? "PARTIAL" : "NOT IMPORTED";
    const { requestId, reportCode } = requestIdOf(String(r.file_name ?? ""), r.remarks ?? null, camsRequestFromNames);
    push({
      firm: String(r.firm),
      received: istText(r.created_at),
      source: String(r.source),
      kind: String(r.kind),
      result,
      status,
      rowsImported: r.rows_imported ?? null,
      rowsTotal: r.rows_total ?? null,
      rowsSkipped: r.rows_skipped ?? null,
      rowsFailed: r.rows_failed ?? null,
      requestId,
      reportCode,
      fileName: String(r.file_name ?? ""),
      why: result === "IMPORTED" ? "" : whyOf(status, r.remarks ?? null),
      importId: String(r.id),
    });
  }
  for (const r of data.unrecognised) {
    const { requestId, reportCode } = requestIdOf(String(r.filename ?? ""), null, camsRequestFromNames);
    push({
      firm: String(r.firm),
      received: istText(r.received_at),
      source: String(r.source ?? ""),
      kind: String(r.kind ?? ""),
      result: "NOT RECOGNISED (mail)",
      status: String(r.outcome),
      rowsImported: null,
      rowsTotal: null,
      rowsSkipped: null,
      rowsFailed: null,
      requestId,
      reportCode,
      fileName: String(r.filename ?? ""),
      why: `${r.reason ?? r.mail_reason ?? "report not recognised"}${r.subject ? ` · mail subject: ${String(r.subject).slice(0, 80)}` : ""}`,
      importId: "",
    });
  }

  const firms = [...byFirm.keys()].sort((a, b) => a.localeCompare(b));
  if (firms.length === 0) {
    console.log("No files found for that period.");
    return;
  }

  // ── printed summary ──────────────────────────────────────────────────────────────────────────
  const tally = (rows: Entry[]) => {
    const t = { imported: 0, partial: 0, not: 0, notRec: 0, rows: 0 };
    for (const e of rows) {
      if (e.result === "IMPORTED") t.imported++;
      else if (e.result === "PARTIAL") t.partial++;
      else if (e.result === "NOT IMPORTED") t.not++;
      else t.notRec++;
      t.rows += e.rowsImported ?? 0;
    }
    return t;
  };
  const pad = (s: string | number, n: number) => String(s).padEnd(n).slice(0, n);
  console.log(`${pad("FIRM", 34)} ${pad("IMPORTED", 9)} ${pad("PARTIAL", 8)} ${pad("NOT IMP.", 9)} ${pad("NOT RECOG.", 11)} ROWS IN`);
  const grand = { imported: 0, partial: 0, not: 0, notRec: 0, rows: 0 };
  for (const f of firms) {
    const t = tally(byFirm.get(f)!);
    grand.imported += t.imported; grand.partial += t.partial; grand.not += t.not; grand.notRec += t.notRec; grand.rows += t.rows;
    console.log(`${pad(f, 34)} ${pad(t.imported, 9)} ${pad(t.partial, 8)} ${pad(t.not, 9)} ${pad(t.notRec, 11)} ${t.rows}`);
  }
  console.log(`${pad("ALL FIRMS", 34)} ${pad(grand.imported, 9)} ${pad(grand.partial, 8)} ${pad(grand.not, 9)} ${pad(grand.notRec, 11)} ${grand.rows}\n`);

  for (const f of firms) {
    const rows = byFirm.get(f)!;
    const bad = rows.filter((e) => e.result !== "IMPORTED");
    console.log(`── ${f}: ${rows.length} file(s), ${rows.length - bad.length} imported, ${bad.length} not fully imported`);
    for (const e of bad.slice(0, 40)) {
      console.log(`   ${e.result.padEnd(20)} ${e.source.padEnd(8)} ${(e.reportCode || e.kind).padEnd(12)} req ${e.requestId || "—"} · ${e.fileName.slice(0, 60)}`);
    }
    if (bad.length > 40) console.log(`   … and ${bad.length - 40} more (all are in the workbook)`);
  }

  // ── workbook ─────────────────────────────────────────────────────────────────────────────────
  const header = [
    "Firm", "Received (IST)", "Registrar", "Report / kind", "Result", "Status", "Rows imported", "Rows in file",
    "Rows skipped", "Rows failed", "Request ID", "Report code", "File name", "Why / remarks", "Import ID",
  ];
  const toRow = (e: Entry) => [
    e.firm, e.received, e.source, e.kind, e.result, e.status, e.rowsImported ?? "", e.rowsTotal ?? "",
    e.rowsSkipped ?? "", e.rowsFailed ?? "", e.requestId, e.reportCode, e.fileName, e.why, e.importId,
  ];
  const wb = XLSX.utils.book_new();
  const summary = [
    ["Firm", "Files", "Imported", "Partial", "Not imported", "Not recognised (mail)", "Rows imported"],
    ...firms.map((f) => {
      const rows = byFirm.get(f)!;
      const t = tally(rows);
      return [f, rows.length, t.imported, t.partial, t.not, t.notRec, t.rows];
    }),
    ["ALL FIRMS", [...byFirm.values()].reduce((s, r) => s + r.length, 0), grand.imported, grand.partial, grand.not, grand.notRec, grand.rows],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summary), "Summary");
  const used = new Set<string>(["Summary"]);
  const csv: string[] = [header.join(",")];
  for (const f of firms) {
    let name = f.replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 28) || "Firm";
    let n = name;
    for (let k = 2; used.has(n.toLowerCase()) || used.has(n); k++) n = `${name.slice(0, 26)} ${k}`;
    used.add(n);
    used.add(n.toLowerCase());
    const rows = byFirm.get(f)!.sort((a, b) => (a.result === b.result ? a.received.localeCompare(b.received) : a.result === "IMPORTED" ? 1 : b.result === "IMPORTED" ? -1 : 0));
    const ws = XLSX.utils.aoa_to_sheet([header, ...rows.map(toRow)]);
    ws["!cols"] = [18, 16, 9, 22, 20, 10, 10, 10, 10, 10, 26, 10, 46, 70, 38].map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(wb, ws, n);
    for (const r of rows) csv.push(toRow(r).map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","));
  }
  const buf: Buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

  try {
    const { putObject, presignedGetUrl, isS3Configured } = await import("../src/lib/storage/s3");
    if (!isS3Configured()) throw new Error("S3 is not configured here");
    const fname = `rta-month-report-${label.replace(/\s+/g, "_")}.xlsx`;
    const key = `reports/rta-month-report/${Date.now()}-${fname}`;
    await putObject(key, buf, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    const url = await presignedGetUrl(key, 24 * 3600, fname);
    console.log(`\nEXCEL (one sheet per firm, valid 24 h):\n${url}\n`);
  } catch (e) {
    console.log(`\nCould not upload the workbook (${(e as Error).message}). Full rows as CSV below:\n`);
    console.log(csv.join("\n"));
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
