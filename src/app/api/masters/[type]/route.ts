import { handleApiError, isUniqueViolation } from "@/lib/api/error-handler";
/**
 * Master values CRUD.
 *
 *   GET    /api/masters/[type]              — list values for a master type
 *   POST   /api/masters/[type]              — add a new value
 *   PATCH  /api/masters/[type]?key=X        — update a value
 *   DELETE /api/masters/[type]?key=X        — soft-deactivate (system defaults can't be deleted, only deactivated)
 */

import { NextRequest, NextResponse } from "next/server";
import { v4 as uuid } from "uuid";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { withTenant } from "@/db/client";
import { requireSession } from "@/lib/auth/session";
import { requireRecordDelete } from "@/lib/auth/record-delete";
import { require as requireCap } from "@/lib/auth/rbac";
import { masterValues } from "@/db/schema";
import { categoryCode } from "@/lib/investors/client-categories";
import { clientsInCategory, loadCategoryRows } from "@/lib/investors/client-categories-server";
import { ASSOCIATE_MASTER, PLATFORM_MASTER, PRODUCT_TYPE_MASTER, isBuiltInProduct, isBusinessMaster, productLabels, slugKey } from "@/lib/business/dropdowns";
import { entriesWithProduct, loadBusinessDropdowns } from "@/lib/business/dropdowns-server";
import {
  RELATIONSHIP_MASTER, addRelationship, changeRelationship, relationshipMasterValues, removeRelationship,
} from "@/lib/families/relationship-master";

export const dynamic = "force-dynamic";

const Body = z.object({
  key: z.string().min(1).max(80).regex(/^[a-z0-9_]+$/, "lowercase, underscore, numbers only"),
  label: z.string().min(1).max(200),
  description: z.string().max(1000).optional(),
  sortOrder: z.number().int().optional(),
  meta: z.record(z.string(), z.any()).optional(),
  isActive: z.boolean().optional(),
});

/** A new category goes after the existing ones. */
async function nextCategoryOrder(tx: Parameters<Parameters<typeof withTenant>[1]>[0]): Promise<number> {
  const rows = await loadCategoryRows(tx);
  return rows.reduce((m, r) => Math.max(m, r.sortOrder ?? 0), 0) + 1;
}

/** The names and keys a Business Entry dropdown already uses. */
async function businessTaken(tx: Parameters<Parameters<typeof withTenant>[1]>[0], type: string) {
  const { products, platforms, associates } = await loadBusinessDropdowns(tx);
  const rows = type === PRODUCT_TYPE_MASTER ? products : type === ASSOCIATE_MASTER ? associates : platforms;
  // A product type's list includes the built-ins even where no row is saved.
  const names: Record<string, string> = type === PRODUCT_TYPE_MASTER ? productLabels(rows) : Object.fromEntries(rows.map((r) => [r.key, r.label]));
  return { rows, names, last: rows.reduce((m, r) => Math.max(m, r.sortOrder ?? 0), 0) };
}

const nameTaken = (names: Record<string, string>, label: string, ownKey?: string | null) =>
  Object.entries(names).some(([k, l]) => k !== ownKey && l.trim().toLowerCase() === label.toLowerCase());

const BAD_NAME = "Give it a name of up to 80 characters.";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ type: string }> }) {
  const { type } = await params;
  try {
    const session = await requireSession();
    const rows = await withTenant(session.tenantId, async (tx) => {
      if (type === RELATIONSHIP_MASTER) return relationshipMasterValues(tx, session.tenantId);
      return tx
        .select()
        .from(masterValues)
        .where(and(eq(masterValues.tenantId, session.tenantId), eq(masterValues.masterType, type as any)))
        .orderBy(asc(masterValues.sortOrder), asc(masterValues.label));
    });
    return NextResponse.json({ values: rows });
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ type: string }> }) {
  const { type } = await params;
  try {
    const session = await requireSession();
    requireCap(session.roles, "settings.masters", session.permissions);
    const raw = await req.json().catch(() => ({}));
    if (type === "client_category") {
      // The key is the short CODE a client carries (A, B, … or PLAT): upper case, letters and digits.
      const code = categoryCode(raw?.key);
      if (!code) return NextResponse.json({ error: "Give the category a short code of letters or digits (up to 6), such as E." }, { status: 400 });
      raw.key = code.toLowerCase(); // validated by Body below, stored upper case
    }
    let businessOrder: number | undefined;
    if (isBusinessMaster(type)) {
      const label = typeof raw?.label === "string" ? raw.label.trim() : "";
      if (!label || label.length > 80) return NextResponse.json({ error: BAD_NAME }, { status: 400 });
      const { names, last } = await withTenant(session.tenantId, (tx) => businessTaken(tx, type));
      if (nameTaken(names, label)) return NextResponse.json({ error: `"${label}" is already in the list.` }, { status: 409 });
      // The firm types only the name; the key is made from it.
      const base = slugKey(label) || `v_${Date.now().toString(36)}`;
      let key = base;
      for (let n = 2; names[key] !== undefined; n++) key = `${base.slice(0, 76)}_${n}`;
      raw.label = label;
      raw.key = key;
      businessOrder = last + 1;
    }
    const parse = Body.safeParse(raw);
    if (!parse.success) return NextResponse.json({ error: "invalid body", issues: parse.error.issues }, { status: 400 });

    // Family relationships live in the list the Families module reads.
    if (type === RELATIONSHIP_MASTER) {
      const refused = await withTenant(session.tenantId, (tx) => addRelationship(tx, session.tenantId, parse.data.key, parse.data.label));
      if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });
      return NextResponse.json({ ok: true }, { status: 201 });
    }

    const id = uuid();
    await withTenant(session.tenantId, async (tx) => {
      await tx.insert(masterValues).values({
        id,
        tenantId: session.tenantId,
        masterType: type as any,
        key: type === "client_category" ? parse.data.key.toUpperCase() : parse.data.key,
        label: type === "client_category" ? parse.data.label.trim() : parse.data.label,
        description: parse.data.description,
        sortOrder: parse.data.sortOrder ?? (type === "client_category" ? await nextCategoryOrder(tx) : (businessOrder ?? 0)),
        meta: parse.data.meta as any,
        isActive: parse.data.isActive ?? true,
        isSystemDefault: false,
      } as any);
    });
    return NextResponse.json({ id }, { status: 201 });
  } catch (err: any) {
    if (isUniqueViolation(err, "master_values_unique")) {
      return NextResponse.json({ error: "key already exists for this master type" }, { status: 409 });
    }
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ type: string }> }) {
  const { type } = await params;
  const url = new URL(req.url);
  const key = url.searchParams.get("key");
  if (!key) return NextResponse.json({ error: "key query param required" }, { status: 400 });
  try {
    const session = await requireSession();
    requireCap(session.roles, "settings.masters", session.permissions);
    const body = await req.json().catch(() => ({}));
    if (type === RELATIONSHIP_MASTER) {
      const refused = await withTenant(session.tenantId, (tx) => changeRelationship(tx, session.tenantId, key, body));
      if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });
      return NextResponse.json({ ok: true });
    }
    if (type === "client_category") {
      if (body.label !== undefined) {
        const label = typeof body.label === "string" ? body.label.trim() : "";
        if (!label) return NextResponse.json({ error: "A category needs a name." }, { status: 400 });
        if (label.length > 40) return NextResponse.json({ error: "Keep the name to 40 characters." }, { status: 400 });
        body.label = label;
      }
    }
    if (isBusinessMaster(type) && body.label !== undefined) {
      const label = typeof body.label === "string" ? body.label.trim() : "";
      if (!label || label.length > 80) return NextResponse.json({ error: BAD_NAME }, { status: 400 });
      const { names } = await withTenant(session.tenantId, (tx) => businessTaken(tx, type));
      if (nameTaken(names, label, key)) return NextResponse.json({ error: `"${label}" is already in the list.` }, { status: 409 });
      body.label = label;
    }
    await withTenant(session.tenantId, async (tx) => {
      await tx
        .update(masterValues)
        .set({
          label: body.label,
          description: body.description,
          sortOrder: body.sortOrder,
          meta: body.meta,
          isActive: body.isActive,
          updatedAt: new Date(),
        } as any)
        .where(
          and(
            eq(masterValues.tenantId, session.tenantId),
            eq(masterValues.masterType, type as any),
            eq(masterValues.key, key)
          )
        );
    });
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ type: string }> }) {
  const { type } = await params;
  const url = new URL(req.url);
  const key = url.searchParams.get("key");
  if (!key) return NextResponse.json({ error: "key query param required" }, { status: 400 });
  try {
    const session = await requireSession();
    requireCap(session.roles, "settings.masters", session.permissions);
    if (type === RELATIONSHIP_MASTER) {
      const refused = await withTenant(session.tenantId, (tx) =>
        removeRelationship(tx, session.tenantId, key, () => requireRecordDelete(session)));
      if (refused) return NextResponse.json({ error: refused.error }, { status: refused.status });
      return NextResponse.json({ ok: true });
    }
    if (type === "client_category") {
      // Deleted for good, but only when no client holds it: a client's category is the
      // code, so deleting a used one would leave them with a grade nobody can pick.
      const code = categoryCode(key);
      if (!code) return NextResponse.json({ error: "Unknown category." }, { status: 400 });
      requireRecordDelete(session);
      const used = await withTenant(session.tenantId, async (tx) => {
        if ((await loadCategoryRows(tx)).length <= 1) return -1;
        const n = await clientsInCategory(tx, code);
        if (n === 0) {
          await tx.delete(masterValues).where(and(eq(masterValues.tenantId, session.tenantId), eq(masterValues.masterType, "client_category" as any), eq(masterValues.key, code)));
        }
        return n;
      });
      if (used === -1) return NextResponse.json({ error: "Keep at least one client category." }, { status: 400 });
      if (used > 0) {
        return NextResponse.json({ error: `${used.toLocaleString("en-IN")} ${used === 1 ? "client is" : "clients are"} in this category. Move them to another category first, or switch it off instead.` }, { status: 409 });
      }
      return NextResponse.json({ ok: true });
    }
    if (isBusinessMaster(type)) {
      const scope = and(eq(masterValues.tenantId, session.tenantId), eq(masterValues.masterType, type as any), eq(masterValues.key, key));
      const refused = await withTenant(session.tenantId, async (tx) => {
        if (type === ASSOCIATE_MASTER) {
          // Entries keep the name as text, so a name can simply go.
          requireRecordDelete(session);
          await tx.delete(masterValues).where(scope);
        } else if (type === PLATFORM_MASTER) {
          // Entries keep the name as text, so a platform can simply go.
          requireRecordDelete(session);
          if ((await loadBusinessDropdowns(tx)).platforms.length <= 1) return "Keep at least one platform, or switch it off instead.";
          await tx.delete(masterValues).where(scope);
        } else if (isBuiltInProduct(key)) {
          await tx.update(masterValues).set({ isActive: false, updatedAt: new Date() } as any).where(scope);
        } else {
          requireRecordDelete(session);
          const n = await entriesWithProduct(tx, key);
          if (n > 0) return `${n.toLocaleString("en-IN")} business ${n === 1 ? "entry is" : "entries are"} filed under this type. Switch it off instead.`;
          await tx.delete(masterValues).where(scope);
        }
        return null;
      });
      if (refused) return NextResponse.json({ error: refused }, { status: 409 });
      return NextResponse.json({ ok: true });
    }
    await withTenant(session.tenantId, async (tx) => {
      // System defaults: deactivate. Custom values: hard delete.
      const scope = and(
        eq(masterValues.tenantId, session.tenantId),
        eq(masterValues.masterType, type as any),
        eq(masterValues.key, key)
      );
      const existing = await tx.select().from(masterValues).where(scope).limit(1);
      if (!existing.length) return;
      if (existing[0].isSystemDefault) {
        await tx
          .update(masterValues)
          .set({ isActive: false, updatedAt: new Date() } as any)
          .where(scope);
      } else {
        requireRecordDelete(session);
        await tx.delete(masterValues).where(scope);
      }
    });
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return handleApiError(err);
  }
}
