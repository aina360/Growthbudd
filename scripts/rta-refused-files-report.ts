/**
 * Every refused RTA file of every firm, with its request ID, the reason and what to do (read-only).
 *   docker exec app-worker-1 npx tsx scripts/rta-refused-files-report.ts [--days 45 | --month 2026-11] [--firm name] [--max 500]
 * Opens each refused ZIP (from the file store) to read the CAMS request inside, and tests the firm's saved
 * passwords against it (the exact AES check). Uploads one Excel: Action list (one line per firm + registrar +
 * request), All refused files, and a sheet per firm. Prints a 24 h download link. No password is printed.
 */
export {};
process.env.ALLOW_SYSTEM_TX ||= "1";

const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const DAYS = Math.max(1, Number(arg("days") ?? 45) || 45);
const MAXF = Math.max(1, Number(arg("max") ?? 500) || 500);
const MAX_BYTES = 60 * 1024 * 1024;

type Row = { id: string; source: string; kind: string; status: string; file_name: string; file_key: string | null; file_size_bytes: number | null; remarks: string | null; created_at: string };
type Out = { firm: string; received: string; source: string; report: string; requestId: string; cause: string; action: string; archive: string; status: string; sizeKb: number | string; fileName: string; importId: string };

const ist = (v: string | Date) => new Date(new Date(v).getTime() + 5.5 * 3600e3).toISOString().replace("T", " ").slice(0, 16);

function reportOf(name: string, kind: string): string {
  const m = name.match(/MFSD\s?-?\d{3}/i)?.[0];
  return (m ? m.replace(/[\s-]/g, "") : kind).toUpperCase();
}

async function main() {
  const { withSystem, withTenant } = await import("../src/db/client");
  const { sql } = await import("drizzle-orm");
  const { getObjectBytes, putObject, presignedGetUrl, isS3Configured } = await import("../src/lib/storage/s3");
  const { getMailbackPasswords, passwordCandidates, passwordsToTry } = await import("../src/lib/rta/mailback-config");
  const { diagnoseZip, fingerprint } = await import("../src/lib/rta/zip-diagnose");
  const { describeZip } = await import("../src/lib/rta/unzip");
  const XLSX = await import("xlsx");

  const month = arg("month");
  const where = month && /^\d{4}-\d{2}$/.test(month)
    ? sql`(i.created_at AT TIME ZONE 'Asia/Kolkata') >= ${month + "-01"}::date AND (i.created_at AT TIME ZONE 'Asia/Kolkata') < (${month + "-01"}::date + interval '1 month')`
    : sql`i.created_at > now() - make_interval(days => ${DAYS}::int)`;
  const firmFilter = arg("firm")?.toLowerCase();

  const firms = (await withSystem(async (tx) => (await tx.execute(sql`
    SELECT DISTINCT t.id, t.display_name AS name FROM tenants t JOIN rta_file_imports i ON i.tenant_id = t.id
    WHERE i.deleted_at IS NULL AND i.status IN ('rejected','failed') AND ${where} ORDER BY t.display_name`)).rows)) as Array<{ id: string; name: string }>;
  console.log(`${firms.length} firm(s) with refused files (${month ?? "last " + DAYS + " days"})\n`);

  const all: Out[] = [];
  for (const f of firms) {
    if (firmFilter && !f.name.toLowerCase().includes(firmFilter)) continue;
    let pw: any = null;
    try { pw = await withTenant(f.id, async (tx) => getMailbackPasswords(tx, f.id)); } catch { pw = null; }
    const label = new Map<string, string>();
    if (pw) for (const s of ["cams", "kfintech"]) for (const e of passwordCandidates(pw, s)) label.set(fingerprint(e.password), e.label);
    const rows = (await withSystem(async (tx) => (await tx.execute(sql`
      SELECT i.id, i.source, i.kind, i.status, i.file_name, i.file_key, i.file_size_bytes, left(i.remarks, 400) AS remarks, i.created_at
      FROM rta_file_imports i WHERE i.tenant_id = ${f.id}::uuid AND i.deleted_at IS NULL AND i.status IN ('rejected','failed') AND ${where}
      ORDER BY i.created_at DESC LIMIT ${MAXF}::int`)).rows)) as Row[];

    let next = 0;
    const work = async () => {
      while (next < rows.length) {
        const r = rows[next++];
        const o: Out = { firm: f.name, received: ist(r.created_at), source: r.source, report: reportOf(r.file_name, r.kind), requestId: "", cause: "", action: "", archive: "", status: r.status, sizeKb: r.file_size_bytes ? Math.round(r.file_size_bytes / 1024) : "", fileName: r.file_name, importId: r.id };
        const kf = r.file_name.match(/MFSD\d{3}_([A-Z]{2,8}\d{5,})/i);
        if (kf) o.requestId = kf[1].toUpperCase();
        const rem = (r.remarks ?? "").replace(/\s+/g, " ");
        const rq = rem.match(/CAMS request ([^.]*?)(?:\.| This file|$)/);
        if (rq) o.requestId = rq[1].trim();
        const looksPw = /password|encrypted|AES|ZipCrypto|ZIP:/i.test(rem);
        const saved = pw ? passwordsToTry(pw, r.source) : [];
        if (!looksPw) { o.cause = "NOT A PASSWORD PROBLEM"; o.action = "Open the file page: " + rem.slice(0, 160); }
        else if (!r.file_key) { o.cause = "FILE NOT STORED"; o.action = "Ask the firm to request the report again"; }
        else if ((r.file_size_bytes ?? 0) > MAX_BYTES) { o.cause = "FILE TOO LARGE TO TEST"; o.action = "Use the key button on the file"; }
        else {
          try {
            const buf = new Uint8Array(await getObjectBytes(r.file_key));
            const d = await describeZip(buf);
            o.archive = d;
            const m = d.match(/CAMS request (.*)$/);
            if (m) o.requestId = m[1];
            if (!saved.length) { o.cause = "NO PASSWORD SAVED"; o.action = "Save the registrar password in Settings > Integrations > RTA Mailback"; }
            else {
              const rep = await diagnoseZip(buf, saved);
              const hits = [...new Set(rep.entries.flatMap((e) => e.matches.map((x) => label.get(x.candidate) ?? "saved")))];
              if (hits.length) { o.cause = "OPENS NOW"; o.action = "A saved password opens it (" + hits.join(", ") + "): Re-import, or wait for the nightly rescan"; }
              else if (rep.verdict.startsWith("ZipCrypto")) { o.cause = "ZIPCRYPTO (unsettled)"; o.action = "Use the stethoscope on the file row"; }
              else if (rep.verdict.startsWith("Not encrypted")) { o.cause = "NOT A PASSWORD PROBLEM"; o.action = rem.slice(0, 160); }
              else { o.cause = "WRONG PASSWORD"; o.action = "Locked with a password the CRM does not hold: make a new schedule/request with the saved password, or type this file's password on its key button"; }
            }
          } catch (e) { o.cause = "COULD NOT TEST"; o.action = (e as Error).message.slice(0, 120); }
        }
        all.push(o);
      }
    };
    await Promise.all([work(), work(), work(), work()]);
    const c: Record<string, number> = {};
    for (const o of all.filter((x) => x.firm === f.name)) c[o.cause] = (c[o.cause] ?? 0) + 1;
    console.log(`${f.name.padEnd(40)} ${rows.length} refused  ${Object.entries(c).map(([k, v]) => `${k}:${v}`).join("  ")}`);
  }

  // one line per firm + registrar + request (what to ask the registrar / recreate)
  const grp = new Map<string, { o: Out; n: number }>();
  for (const o of all) {
    const k = [o.firm, o.source, o.report, o.requestId || "-", o.cause].join("|");
    const g = grp.get(k);
    if (g) g.n++; else grp.set(k, { o, n: 1 });
  }
  const H = ["Firm", "Registrar", "Report", "Request ID", "Cause", "Files", "What to do"];
  const actions = [...grp.values()].sort((a, b) => a.o.firm.localeCompare(b.o.firm) || a.o.source.localeCompare(b.o.source)).map(({ o, n }) => [o.firm, o.source, o.report, o.requestId, o.cause, n, o.action]);
  const H2 = ["Firm", "Received (IST)", "Registrar", "Report", "Request ID", "Cause", "What to do", "Archive", "Status", "Size KB", "File name", "Import ID"];
  const row2 = (o: Out) => [o.firm, o.received, o.source, o.report, o.requestId, o.cause, o.action, o.archive, o.status, o.sizeKb, o.fileName, o.importId];
  const wb = XLSX.utils.book_new();
  const sheet = (name: string, head: string[], data: any[][], w: number[]) => {
    const ws = XLSX.utils.aoa_to_sheet([head, ...data]);
    ws["!cols"] = w.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(wb, ws, name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31));
  };
  sheet("Action list", H, actions, [34, 10, 12, 30, 24, 7, 90]);
  sheet("All refused files", H2, all.sort((a, b) => a.firm.localeCompare(b.firm) || b.received.localeCompare(a.received)).map(row2), [30, 16, 9, 12, 28, 24, 70, 40, 9, 8, 46, 38]);
  const used = new Set<string>(["Action list", "All refused files"]);
  for (const f of [...new Set(all.map((o) => o.firm))]) {
    let n = f.replace(/[\\/?*[\]:]/g, " ").slice(0, 28), k = 2;
    while (used.has(n)) n = `${f.slice(0, 25)} ${k++}`;
    used.add(n);
    sheet(n, H2, all.filter((o) => o.firm === f).map(row2), [30, 16, 9, 12, 28, 24, 70, 40, 9, 8, 46, 38]);
  }
  const buf: Buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  try {
    if (!isS3Configured()) throw new Error("S3 is not configured here");
    const fname = `rta-refused-files-${month ?? DAYS + "d"}.xlsx`;
    const key = `reports/rta-refused-files/${Date.now()}-${fname}`;
    await putObject(key, buf, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    console.log(`\nEXCEL (Action list + every refused file + a sheet per firm, valid 24 h):\n${await presignedGetUrl(key, 24 * 3600, fname)}\n`);
  } catch (e) {
    console.log(`\nCould not upload (${(e as Error).message}). ${all.length} rows were read.`);
  }
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
