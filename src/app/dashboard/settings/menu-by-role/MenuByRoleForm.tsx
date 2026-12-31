"use client";

/**
 * Settings → Menu by role. For each role, tick the sidebar items its people see
 * first; everything else waits under "All modules" in their sidebar. The owner
 * always sees the full menu. Ticking only SHOWS an item to someone who may
 * already open it — access is still Team & roles. "Only these modules"
 * leaves out "All modules" for the role and closes the rest.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { FormActions } from "@/components/ui/FormActions";
import { notify } from "@/components/ui/Toast";
import { DEFAULT_ROLE_MENUS, menuChoices, MENU_ROLES, onePolicyItem, type MenuRole } from "@/lib/nav/short-menu";

type State = { enabled: boolean; menus: Record<MenuRole, string[]>; only: MenuRole[] };

export function MenuByRoleForm({ initial, onePolicyList, rfq, reports }: { initial: State; onePolicyList: boolean; rfq: boolean; reports: boolean }) {
  const router = useRouter();
  const [state, setState] = useState<State>(initial);
  const [role, setRole] = useState<MenuRole>("rm");
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  const chosen = new Set(state.menus[role]);
  function update(next: State) {
    setState(next);
    setDirty(true);
  }
  function toggle(href: string) {
    const list = chosen.has(href) ? state.menus[role].filter((h) => h !== href) : [...state.menus[role], href];
    update({ ...state, menus: { ...state.menus, [role]: list } });
  }
  function resetRole() {
    const list = DEFAULT_ROLE_MENUS[role];
    update({ ...state, menus: { ...state.menus, [role]: onePolicyList ? onePolicyItem(list) : [...list] } });
  }

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/settings/role-menus", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(state),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? "Could not save");
      setDirty(false);
      notify.success(state.enabled ? "Menu saved. Your team sees it on their next page." : "Short menu switched off. Everyone sees the full menu.");
      router.refresh();
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  const onlyThese = state.only.includes(role);
  function toggleOnly() {
    update({ ...state, only: onlyThese ? state.only.filter((r) => r !== role) : [...state.only, role] });
  }

  const roleLabel = MENU_ROLES.find((r) => r.key === role)?.label ?? role;

  return (
    <div className="space-y-4">
      <Card className="px-5 py-4">
        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            className="mt-1"
            checked={state.enabled}
            onChange={(e) => update({ ...state, enabled: e.target.checked })}
          />
          <span>
            <span className="block text-sm font-semibold">Short menu for the team</span>
            <span className="block text-xs text-muted-foreground">
              Each person sees their role&apos;s items first. The rest are under &ldquo;All modules&rdquo;. The owner always sees everything.
            </span>
          </span>
        </label>
      </Card>

      {state.enabled && (
        <Card>
          <CardHeader
            title={roleLabel}
            subtitle={`${state.menus[role].length + 1} items, with Dashboard`}
            action={
              <Button variant="ghost" size="sm" onClick={resetRole} icon={<RotateCcw className="size-3.5" />}>
                Default
              </Button>
            }
          />
          <CardBody>
          <div className="flex flex-wrap gap-1.5 mb-4" role="tablist" aria-label="Role">
            {MENU_ROLES.map((r) => (
              <Button
                key={r.key}
                size="sm"
                variant={r.key === role ? "primary" : "secondary"}
                aria-pressed={r.key === role}
                onClick={() => setRole(r.key)}
              >
                {r.label}
              </Button>
            ))}
          </div>
          <label className="flex items-start gap-2 text-sm cursor-pointer mb-4">
            <input type="checkbox" className="mt-0.5" checked={onlyThese} onChange={toggleOnly} />
            <span>
              Only these modules
              <span className="block text-xs text-muted-foreground">No &ldquo;All modules&rdquo;, and the other modules do not open.</span>
            </span>
          </label>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {menuChoices(onePolicyList, rfq, reports).map((g) => (
              <fieldset key={g.title} className="space-y-1.5">
                <legend className="text-2xs font-bold uppercase tracking-wide text-muted-foreground mb-1">{g.title}</legend>
                {g.items.map((it) => (
                  <label key={it.href} className="flex items-center gap-2 text-sm cursor-pointer">
                    <input type="checkbox" checked={chosen.has(it.href)} onChange={() => toggle(it.href)} />
                    {it.label}
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
          </CardBody>
        </Card>
      )}

      <FormActions status={dirty ? "Unsaved changes" : "All changes saved"}>
        <Button variant="primary" onClick={save} loading={saving} disabled={!dirty || saving}>Save</Button>
      </FormActions>
    </div>
  );
}
