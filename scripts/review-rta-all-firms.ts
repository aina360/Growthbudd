/**
 * Review EVERY firm's RTA (CAMS / KFintech) imports in one pass — read-only.
 *
 *   docker exec app-worker-1 npx tsx scripts/review-rta-all-firms.ts            # last 45 days
 *   docker exec app-worker-1 npx tsx scripts/review-rta-all-firms.ts --days 90
 *   docker exec app-worker-1 npx tsx scripts/review-rta-all-firms.ts --samples 12
 *
 * For each firm it prints: how many ZIP passwords are saved (CAMS / KFintech), what the last N
 * days of files did (by registrar and status), and — for the newest refused files — whether ANY
 * saved password opens the archive (the exact AES check, so a "no" is certain) and what kind of
 * archive it is. Each firm ends with ONE of these causes:
 *
 *   NO PASSWORD SAVED       the firm has nothing saved for the registrar whose files are refused
 *   WRONG PASSWORD          saved passwords are tried in every usual form; none fits (the registrar
 *                           locked the file with a password the CRM does not hold — change the
 *                           schedule / request so it uses the saved one)
 *   OPENS NOW               a saved password DOES open it: the CRM refused it under an older
 *                           opener / before the password was saved — a rescan will import it
 *   NOT A PASSWORD PROBLEM  failures that are about layout / content, not the archive's lock
 *   HEALTHY                 nothing refused
 *
 * Nothing is changed, queued or deleted. Passwords are never printed (a label and a length/hash only).
 */
export {}; // a module, so `main` does not collide with the other scripts' global `main`
process.env.ALLOW_SYSTEM_TX ||= "1";

const num = (name: string, dflt: number) => {
  const i = process.argv.indexOf(`--${name}`);
  const n = i >= 0 ? Number(process.argv[i + 1]) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : dflt;
};
const DAYS = num("days", 45);
const SAMPLES = num("samples", 6);
const MAX_BYTES = 60 * 1024 * 1024;

type Row = {
  id: string; source: string; kind: string; status: string; file_name: string;
  file_key: string | null; file_size_bytes: number | null; remarks: string | null; created_at: string;
};

async function main() {
  const { withSystem, withTenant } = await import("../src/db/client");
  const { sql } = await import("drizzle-orm");
  const { getObjectBytes } = await import("../src/lib/storage/s3");
  const { getMailbackPasswords, passwordCandidates, passwordsToTry } = await import("../src/lib/rta/mailback-config");
  const { diagnoseZip, fingerprint } = await import("../src/lib/rta/zip-diagnose");
  const { describeZip } = await import("../src/lib/rta/unzip");

  const firms = await withSystem(async (tx) => {
    const r = await tx.execute(sql`
      SELECT t.id, t.display_name AS name
      FROM tenants t
      WHERE EXISTS (SELECT 1 FROM rta_file_imports i WHERE i.tenant_id = t.id AND i.deleted_at IS NULL
                      AND i.created_at > now() - make_interval(days => ${DAYS}::int))
         OR EXISTS (SELECT 1 FROM tenant_integrations x WHERE x.tenant_id = t.id AND x.provider = 'rta_mailback')
      ORDER BY t.display_name`);
    return r.rows as Array<{ id: string; name: string }>;
  });
  console.log(`Reviewing ${firms.length} firm(s) · last ${DAYS} days · up to ${SAMPLES} refused files each\n`);

  const summary: Array<{ firm: string; cause: string }> = [];

  for (const f of firms) {
    console.log("=".repeat(78));
    console.log(`FIRM: ${f.name}  (${f.id})`);

    let pw: Awaited<ReturnType<typeof getMailbackPasswords>>;
    try {
      pw = await withTenant(f.id, async (tx) => getMailbackPasswords(tx, f.id));
    } catch (e) {
      console.log(`  CANNOT READ saved passwords: ${(e as Error).message}`);
      summary.push({ firm: f.name, cause: "CANNOT DECRYPT saved passwords (ENCRYPTION_KEY mismatch)" });
      continue;
    }
    const nCams = passwordCandidates(pw, "cams").length;
    const nKf = passwordCandidates(pw, "kfintech").length;
    console.log(`  saved ZIP passwords: CAMS ${nCams} · KFintech ${nKf}`);

    const counts = await withSystem(async (tx) => {
      const r = await tx.execute(sql`
        SELECT source, status, count(*)::int AS n, max(created_at) AS last
        FROM rta_file_imports
        WHERE tenant_id = ${f.id}::uuid AND deleted_at IS NULL
          AND created_at > now() - make_interval(days => ${DAYS}::int)
        GROUP BY source, status ORDER BY source, status`);
      return r.rows as Array<{ source: string; status: string; n: number; last: string }>;
    });
    if (!counts.length) console.log("  no RTA files in this window");
    for (const c of counts) console.log(`  ${c.source.padEnd(9)} ${c.status.padEnd(10)} ${String(c.n).padStart(4)}   last ${new Date(c.last).toISOString().slice(0, 16)}Z`);

    const lastGood = await withSystem(async (tx) => {
      const r = await tx.execute(sql`
        SELECT source, max(created_at) AS last FROM rta_file_imports
        WHERE tenant_id = ${f.id}::uuid AND deleted_at IS NULL AND status IN ('completed','partial')
        GROUP BY source`);
      return r.rows as Array<{ source: string; last: string }>;
    });
    for (const s of ["cams", "kfintech"]) {
      const g = lastGood.find((x) => x.source === s);
      console.log(`  last successful ${s}: ${g ? new Date(g.last).toISOString().slice(0, 10) : "never"}`);
    }

    const refused = await withSystem(async (tx) => {
      const r = await tx.execute(sql`
        SELECT id, source, kind, status, file_name, file_key, file_size_bytes, left(remarks, 260) AS remarks, created_at
        FROM rta_file_imports
        WHERE tenant_id = ${f.id}::uuid AND deleted_at IS NULL
          AND status IN ('rejected','failed')
          AND created_at > now() - make_interval(days => ${DAYS}::int)
        ORDER BY created_at DESC LIMIT ${SAMPLES}::int`);
      return r.rows as Row[];
    });

    if (!refused.length) {
      console.log("  CAUSE: HEALTHY — nothing refused in this window");
      summary.push({ firm: f.name, cause: "HEALTHY" });
      continue;
    }

    const tally = { opens: 0, wrong: 0, nosaved: 0, notpw: 0, unreadable: 0, zipcrypto: 0 };
    for (const r of refused) {
      const head = `  - ${r.created_at ? new Date(r.created_at).toISOString().slice(0, 16) : ""}Z ${r.source}/${r.kind} [${r.status}] ${r.file_name}`;
      const saved = passwordsToTry(pw, r.source);
      const looksPw = /password|encrypted|AES|ZipCrypto|ZIP:/i.test(r.remarks ?? "");
      if (!r.file_key) { console.log(`${head}\n      file no longer stored — cannot test`); tally.unreadable++; continue; }
      if ((r.file_size_bytes ?? 0) > MAX_BYTES) { console.log(`${head}\n      file over 60 MB — skipped`); tally.unreadable++; continue; }
      if (!looksPw) {
        console.log(`${head}\n      not a password refusal: ${(r.remarks ?? "").replace(/\s+/g, " ").slice(0, 200)}`);
        tally.notpw++;
        continue;
      }
      if (!saved.length) {
        console.log(`${head}\n      NO PASSWORD SAVED for ${r.source} or the other registrar`);
        tally.nosaved++;
        continue;
      }
      try {
        const buf = new Uint8Array(await getObjectBytes(r.file_key));
        const desc = await describeZip(buf);
        const rep = await diagnoseZip(buf, saved);
        // fingerprint -> labels, so a match is named by its Settings label
        const label = new Map<string, string>();
        for (const src of ["cams", "kfintech"]) for (const e of passwordCandidates(pw, src)) label.set(fingerprint(e.password), `"${e.label}" (under ${src})`);
        const hits = rep.entries.flatMap((e) => e.matches.map((m) => `${label.get(m.candidate) ?? m.candidate} as ${m.form}`));
        const uniq = [...new Set(hits)];
        console.log(`${head}\n      archive: ${desc}; tried ${saved.length} saved password(s)`);
        if (uniq.length) { console.log(`      OPENS with ${uniq.join("; ")}`); tally.opens++; }
        else if (rep.verdict.startsWith("ZipCrypto")) { console.log("      ZipCrypto — header cannot settle it; the importer's full check decides"); tally.zipcrypto++; }
        else if (rep.verdict.startsWith("Not encrypted")) { console.log("      not encrypted — not a password problem"); tally.notpw++; }
        else if (rep.verdict.startsWith("No candidate")) { console.log("      NO saved password fits (any usual form): locked with another password"); tally.wrong++; }
        else { console.log(`      ${rep.verdict}`); tally.notpw++; }
      } catch (e) {
        console.log(`${head}\n      could not test: ${(e as Error).message}`);
        tally.unreadable++;
      }
    }

    let cause: string;
    if (tally.opens) cause = `OPENS NOW — ${tally.opens} refused file(s) open with a saved password: run a rescan (nightly rta-rerun does it) or Re-import`;
    else if (tally.nosaved && !tally.wrong) cause = "NO PASSWORD SAVED — save the registrar's password in Settings → Integrations → RTA Mailback";
    else if (tally.wrong) cause = `WRONG PASSWORD — ${tally.wrong} file(s) locked with a password the CRM does not hold (new schedule using the saved password)`;
    else if (tally.zipcrypto) cause = "ZIPCRYPTO — settle with the importer / stethoscope on the row";
    else if (tally.notpw) cause = "NOT A PASSWORD PROBLEM — see the remarks above (layout / content)";
    else cause = "UNKNOWN — files could not be tested (not stored / too large)";
    console.log(`  CAUSE: ${cause}`);
    summary.push({ firm: f.name, cause });
  }

  console.log("\n" + "=".repeat(78));
  console.log("SUMMARY");
  for (const s of summary) console.log(`  ${s.firm.padEnd(38)} ${s.cause}`);
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
