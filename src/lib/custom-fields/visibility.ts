/**
 * "Show only when" for custom fields (custom_field_defs.show_when, migration
 * 0405): a field can appear only while another custom field of the same module
 * holds one of the chosen answers. Pure, so the forms, the record pages, the
 * settings editor and the APIs decide it the same way.
 *
 * It fails OPEN: a rule that no longer makes sense (its field was deleted, its
 * answers were removed, two fields wait on each other) shows the field, so
 * saved data never drops out of sight.
 */

/** A checkbox answers "true" or "false" (never ticked = "false"). */
export type ShowWhen = { field: string; in: string[] };

export type VisibilityDef = {
  key: string;
  type: string;
  options?: string[] | null;
  showWhen?: ShowWhen | null;
};

type Values = Record<string, unknown> | null | undefined;

const CHOICE = ["select", "radio", "multiselect"];

/** The answers a field can control others with; empty when its answers are not a fixed list. */
export function controllerAnswers(def: Pick<VisibilityDef, "type" | "options">): Array<{ value: string; label: string }> {
  if (def.type === "checkbox") return [{ value: "true", label: "Yes" }, { value: "false", label: "No" }];
  if (!CHOICE.includes(def.type)) return [];
  return (def.options ?? []).map((o) => ({ value: o, label: o }));
}

function answersHeld(def: VisibilityDef, raw: unknown): string[] {
  if (def.type === "checkbox") return [String(raw === true || raw === "true")];
  if (Array.isArray(raw)) return raw.map(String);
  return raw === undefined || raw === null || raw === "" ? [] : [String(raw)];
}

/** The rule as it applies today: its field exists and still offers the answers. Null = always shown. */
export function activeRule<T extends VisibilityDef>(def: VisibilityDef, defs: T[]): { controller: T; in: string[] } | null {
  const rule = def.showWhen;
  if (!rule || typeof rule.field !== "string" || !Array.isArray(rule.in)) return null;
  const controller = defs.find((d) => d.key === rule.field);
  if (!controller) return null;
  const offered = new Set(controllerAnswers(controller).map((a) => a.value));
  const answers = rule.in.filter((v) => offered.has(v));
  return answers.length ? { controller, in: answers } : null;
}

/** Does `def` wait, directly or through other fields, on the field called `key`? */
function waitsOn(def: VisibilityDef, key: string, defs: VisibilityDef[]): boolean {
  const seen = new Set<string>();
  let at: VisibilityDef | undefined = activeRule(def, defs)?.controller;
  while (at && !seen.has(at.key)) {
    if (at.key === key) return true;
    seen.add(at.key);
    at = activeRule(at, defs)?.controller;
  }
  return false;
}

/** Is the field on screen, given the record's values? A field whose controller is hidden is hidden too. */
export function isFieldShown(def: VisibilityDef, values: Values, defs: VisibilityDef[]): boolean {
  const rule = activeRule(def, defs);
  if (!rule || waitsOn(def, def.key, defs)) return true;
  if (!isFieldShown(rule.controller, values, defs)) return false;
  return answersHeld(rule.controller, values?.[rule.controller.key]).some((v) => rule.in.includes(v));
}

export function shownFields<T extends VisibilityDef>(defs: T[], values: Values): T[] {
  return defs.filter((d) => isFieldShown(d, values, defs));
}

function isEmptyValue(v: unknown): boolean {
  return v === undefined || v === null || v === "" || v === false || (Array.isArray(v) && v.length === 0);
}

/** First required field on screen with no value — for pre-save validation. Returns null if all good. */
export function missingRequired<T extends VisibilityDef & { required: boolean }>(defs: T[], values: Record<string, unknown>): T | null {
  return defs.find((d) => d.required && isEmptyValue(values[d.key]) && isFieldShown(d, values, defs)) ?? null;
}

/**
 * What a form sends: a hidden field goes back to its saved value (or is left out
 * when there is none), so nobody saves an answer they can no longer see.
 */
export function settleHidden(
  defs: VisibilityDef[],
  values: Record<string, any>,
  saved?: Record<string, any> | null,
): Record<string, any> {
  const out = { ...values };
  for (const d of defs) {
    if (isFieldShown(d, values, defs)) continue;
    if (saved?.[d.key] !== undefined) out[d.key] = saved[d.key];
    else delete out[d.key];
  }
  return out;
}

/** Server side of a save: a hidden field the request left out keeps what the record holds. */
export function keepHidden(
  defs: VisibilityDef[],
  next: Record<string, unknown>,
  sent: Values,
  existing: Values,
): Record<string, unknown> {
  const out = { ...next };
  for (const d of defs) {
    const held = existing?.[d.key];
    if (held === undefined || isFieldShown(d, next, defs)) continue;
    // A checkbox left out of the request reads as false, so look at what was sent too.
    if (sent?.[d.key] === undefined || next[d.key] === undefined) out[d.key] = held;
  }
  return out;
}

/** The fields `selfKey` (null for a new field) may wait on: a fixed list of answers, not itself, no loop. */
export function controllerChoices<T extends VisibilityDef>(defs: T[], selfKey: string | null): T[] {
  return defs.filter(
    (d) => controllerAnswers(d).length > 0 && d.key !== selfKey && !(selfKey && waitsOn(d, selfKey, defs)),
  );
}

/** Why a rule can't be saved, or null when it can. */
export function showWhenProblem(rule: ShowWhen, selfKey: string | null, defs: VisibilityDef[]): string | null {
  if (rule.field === selfKey) return "A field can't depend on itself.";
  const controller = defs.find((d) => d.key === rule.field);
  if (!controller) return "Pick a field for \"Show only when\".";
  const offered = new Set(controllerAnswers(controller).map((a) => a.value));
  if (!offered.size) return "\"Show only when\" needs a dropdown, radio, multi-select or checkbox field.";
  if (selfKey && waitsOn(controller, selfKey, defs)) return "Those two fields would depend on each other.";
  if (!rule.in.length) return "Pick at least one value for \"Show only when\".";
  if (rule.in.some((v) => !offered.has(v))) return "One of the chosen values is no longer an option.";
  return null;
}

/** "When Client type is NRI, OCI" — null when the field always shows. */
export function ruleText(def: VisibilityDef, defs: Array<VisibilityDef & { label: string }>): string | null {
  const rule = activeRule(def, defs);
  if (!rule) return null;
  const names = controllerAnswers(rule.controller).filter((a) => rule.in.includes(a.value)).map((a) => a.label);
  const more = names.length > 3 ? ` +${names.length - 3}` : "";
  return `When ${rule.controller.label} is ${names.slice(0, 3).join(", ")}${more}`;
}
