import { handleApiError } from "@/lib/api/error-handler";
/**
 * POST /api/leads/import/commit  Body: { mapping, rows }
 */

import { transitionTo } from "@/lib/blueprints/engine";
import { readYes } from "@/lib/leads/do-not-contact";
import { CANONICAL_LEAD_STAGES, normalizeEmail, normalizeLeadStage, normalizePhoneLast10 } from "@/lib/leads/normalize";
import { NextRequest, NextResponse } from "next/server";
import { v4 as uuid } from "uuid";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { require as requireCap } from "@/lib/auth/rbac";
import { assertActiveLicense } from "@/lib/auth/license";
import { recordAudit, clientMetaFromHeaders } from "@/lib/audit";
import { scoreFields } from "@/lib/leads/score";
import { INSURANCE_LEAD_STAGES, lineOfLeadProduct, readNature, readProduct } from "@/lib/insurance/leads/core";
import { hasInsuranceLeads } from "@/lib/insurance/leads/service";
import { loadCustomFieldDefs, sanitizeCustomFields } from "@/lib/custom-fields/values";
import { lineProblem } from "@/lib/insurance/staff-line";

export const dynamic = "force-dynamic";

const Body = z.object({
  mapping: z.record(z.string(), z.string()),
  // Bound the payload: the import runs as one transaction, so an unbounded
  // array would hold a write lock + memory for minutes. 10k/upload is well above
  // a normal book migration; larger imports should be split.
  rows: z.array(z.record(z.string(), z.any())).max(10000),
});

const VALID_STAGES = new Set(["new", "contacted", "qualified", "proposal_sent", "converted", "lost", "cold"]);
const VALID_SOURCES = new Set([
  "website", "referral", "meta_ads", "google_ads", "linkedin", "youtube",
  "webinar", "event", "walk_in", "manual", "other",
]);
const VALID_AUM = new Set(["under_10l", "10l_50l", "50l_2cr", "hni_2cr_plus"]);
const VALID_LEAD_TYPE = new Set(["individual", "hni", "nri", "huf", "corporate", "minor"]);

const numOrNull = (v: string) => { const n = Number(String(v).replace(/[,₹\s]/g, "")); return Number.isFinite(n) && n >= 0 ? n : null; };
/** Split a "a, b; c" cell into a clean string array (for jsonb columns). */
const listOrNull = (v: string): string[] | null => {
  const parts = String(v).split(/[,;|]/).map((s) => s.trim()).filter(Boolean).slice(0, 20);
  return parts.length ? parts : null;
};
/** Lenient date → ISO yyyy-mm-dd (DD-MM-YYYY, DD/MM/YYYY, Excel serial, ISO). */
function dateOrNull(v: string): string | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  if (/^\d{4,6}$/.test(s)) {
    const serial = parseInt(s, 10);
    if (serial > 0 && serial < 100000) { const d = new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000); if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10); }
  }
  const m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    let day = +m[1], mon = +m[2], year = +m[3];
    if (year < 100) year += year < 50 ? 2000 : 1900;
    if (mon > 12 && day <= 12) { const t = day; day = mon; mon = t; }
    if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31) { const d = new Date(Date.UTC(year, mon - 1, day)); if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10); }
    return null;
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export async function POST(req: NextRequest) {
  try {
    const session = await requireSession();
    requireCap(session.roles, "lead.edit.all", session.permissions);
    await assertActiveLicense(session.tenantId, session.roles);

    const parse = Body.safeParse(await req.json().catch(() => ({})));
    if (!parse.success) return NextResponse.json({ error: "invalid body" }, { status: 400 });
    const clientMeta = clientMetaFromHeaders(req.headers);

    const reverse: Record<string, string> = {};
    for (const [src, our] of Object.entries(parse.data.mapping)) if (our) reverse[our] = src;
    if (!reverse.name) return NextResponse.json({ error: "mapping must include name" }, { status: 400 });

    function pick(row: any, h?: string) {
      if (!h) return "";
      const v = row[h];
      return v === null || v === undefined ? "" : String(v).trim();
    }

    const insurance = await hasInsuranceLeads(session);
    let inserted = 0;
    let skipped = 0;
    const errors: Array<{ rowIndex: number; error: string }> = [];

    await withTenant(session.tenantId, async (tx) => {
      // Firm custom-field definitions — any mapped cf_* column is sanitized + stored.
      const cfDefs = await loadCustomFieldDefs(tx, session.tenantId, "lead");

      for (let i = 0; i < parse.data.rows.length; i++) {
        const row = parse.data.rows[i];
        const name = pick(row, reverse.name);
        if (!name) {
          errors.push({ rowIndex: i, error: "missing name" });
          continue;
        }
        const sourceRaw = pick(row, reverse.source).toLowerCase().replace(/\s+/g, "_");
        const source = VALID_SOURCES.has(sourceRaw) ? sourceRaw : "manual";
        const stageRaw = pick(row, reverse.stage).toLowerCase().replace(/\s+/g, "_");
        // The board's own stage (old names like "contacted" / "lost" map onto
        // it); the lead is saved as New and its journey then moved there below,
        // so the journey card and the board agree from the first day.
        const stage = VALID_STAGES.has(stageRaw) || (CANONICAL_LEAD_STAGES as readonly string[]).includes(stageRaw)
          ? normalizeLeadStage(stageRaw)
          : "new";
        const leadId = uuid();
        const productRaw = insurance ? pick(row, reverse.insuranceProduct) : "";
        const product = productRaw ? readProduct(productRaw) : null;
        if (productRaw && !product) errors.push({ rowIndex: i, error: `Saved without the insurance product: "${productRaw.slice(0, 60)}" is not one of the products.` });
        const notMine = lineProblem(session, lineOfLeadProduct(product));
        if (notMine) { errors.push({ rowIndex: i, error: notMine }); continue; }
        const nature = product ? readNature(pick(row, reverse.policyNature)) ?? "New" : null;
        const company = insurance ? pick(row, reverse.companyName).slice(0, 200) || null : null;

        const emailVal = pick(row, reverse.email) || null;
        const phoneVal = pick(row, reverse.phone) || null;
        const phoneNorm = normalizePhoneLast10(phoneVal), emailNorm = normalizeEmail(emailVal);
        // Insurance leads: a mobile or email that an open lead has already is that lead, not a second one.
        if (insurance && ((phoneNorm?.length === 10) || emailNorm)) {
          const [open] = (await tx.execute(sql`
            SELECT 1 FROM leads l WHERE l.tenant_id = ${session.tenantId}::uuid AND l.stage NOT IN ('won_lead', 'converted', 'lost', 'not_qualified', 'not_interested') AND l.converted_investor_id IS NULL AND l.lost_reason IS DISTINCT FROM '__deleted__'
               AND (l.phone_normalized = ${phoneNorm?.length === 10 ? phoneNorm : null}::text OR l.email_normalized = ${emailNorm}::text) LIMIT 1`)).rows;
          if (open) {
            skipped++;
            errors.push({ rowIndex: i, error: "Left out: already an open lead with this mobile or email" });
            continue;
          }
        }
        const intendedVal = pick(row, reverse.intendedAmount) || null;
        // New-lead-form fields.
        const aumRaw = pick(row, reverse.aumPotential).toLowerCase().replace(/\s+/g, "_");
        const aum = VALID_AUM.has(aumRaw) ? aumRaw : null;
        const ltRaw = pick(row, reverse.leadType).toLowerCase().replace(/\s+/g, "_");
        const leadType = VALID_LEAD_TYPE.has(ltRaw) ? ltRaw : null;
        const interest = listOrNull(pick(row, reverse.interestedIn));
        const occupation = pick(row, reverse.occupation) || null;
        const currentInv = listOrNull(pick(row, reverse.currentInvestments));
        const profile = occupation || currentInv ? { occupation: occupation ?? undefined, currentInvestments: currentInv ?? undefined } : null;
        const tags = listOrNull(pick(row, reverse.tags));
        // Custom fields: read each mapped cf_* column, sanitize against defs.
        const rawCf: Record<string, any> = {};
        for (const d of cfDefs) rawCf[d.key] = pick(row, reverse[d.key]);
        const cleanCf = sanitizeCustomFields(cfDefs, rawCf);
        const cfJson = Object.keys(cleanCf).length ? JSON.stringify(cleanCf) : null;
        // Deterministic initial score from the imported signals.
        const sc = scoreFields({
          source,
          stage,
          intendedAmount: intendedVal,
          email: emailVal,
          phone: phoneVal,
        });

        try {
          await tx.execute(sql`
            INSERT INTO leads (
              id, tenant_id, branch_id, name, email, phone, alt_phone, alt_email, pan, city, pincode,
              source, source_campaign, stage, stage_changed_at, score, intended_amount,
              expected_business_amount, aum_potential, lead_type, interest_products, profile,
              referred_by_name, next_follow_up_at, tags,
              lead_score, score_band, scored_at,
              owner_id, notes, custom_fields, pipeline, insurance_product, policy_nature, company_name, phone_normalized, email_normalized, do_not_contact, created_at, updated_at
            )
            VALUES (
              ${leadId}, ${session.tenantId}, ${session.branchId ?? null},
              ${name},
              ${emailVal},
              ${phoneVal},
              ${pick(row, reverse.altPhone) || null},
              ${pick(row, reverse.altEmail) || null},
              ${pick(row, reverse.pan).toUpperCase() || null},
              ${pick(row, reverse.city) || null},
              ${pick(row, reverse.pincode) || null},
              ${source}, ${pick(row, reverse.campaignName) || null},
              'new', now(),
              ${pick(row, reverse.score) || "0"},
              ${intendedVal},
              ${numOrNull(pick(row, reverse.expectedBusinessAmount))},
              ${aum}, ${leadType},
              ${interest ? JSON.stringify(interest) : "[]"}::jsonb,
              ${profile ? JSON.stringify(profile) : "{}"}::jsonb,
              ${pick(row, reverse.referredByName) || null},
              ${dateOrNull(pick(row, reverse.nextFollowUpAt))},
              ${tags ? JSON.stringify(tags) : "[]"}::jsonb,
              ${sc.leadScore}, ${sc.scoreBand}, now(),
              ${session.userId},
              ${pick(row, reverse.notes) || null},
              ${cfJson}::jsonb,
              ${product ? "insurance" : "mf"}, ${product}, ${nature}, ${company},
              ${phoneNorm}, ${emailNorm}, ${insurance && readYes(pick(row, reverse.doNotContact))},
              now(), now()
            )
          `);
          inserted++;
          if (stage !== "new" && (!product || INSURANCE_LEAD_STAGES.includes(stage))) {
            try {
              await tx.transaction(async (sp: any) => {
                if (stage === "not_qualified") {
                  await sp.execute(sql`UPDATE leads SET lost_reason = 'Imported as not qualified' WHERE id = ${leadId}::uuid AND lost_reason IS NULL`);
                }
                const moved = await transitionTo(sp, session.tenantId, leadId, stage, {
                  actorUserId: session.userId,
                  actorRoles: session.roles ?? [],
                  remarks: "Imported at this stage.",
                  systemBypass: true,
                  // History being loaded, not work happening now: no stage
                  // automations (messages, tasks) for each imported row.
                  suppressAutomations: true,
                });
                if (!moved.ok) throw new Error(moved.reason ?? "journey refused the stage");
              });
            } catch (err: any) {
              errors.push({ rowIndex: i, error: `Saved as New — its stage could not be set: ${String(err?.message ?? err).slice(0, 120)}` });
            }
          }
        } catch (err: any) {
          errors.push({ rowIndex: i, error: String(err.message ?? "insert failed") });
        }
      }

      await recordAudit(tx, {
        tenantId: session.tenantId,
        actorUserId: session.userId,
        action: "lead.bulk_import",
        entityType: "lead",
        entityId: null,
        meta: { inserted, skipped, errored: errors.length - skipped, totalRows: parse.data.rows.length },
        ...clientMeta,
      });
    });

    return NextResponse.json({ inserted, skipped, errored: errors.length - skipped, errors: errors.slice(0, 50) });
  } catch (err: any) {
    return handleApiError(err);
  }
}
