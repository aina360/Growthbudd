import { describe, expect, it } from "vitest";
import {
  controllerChoices, isFieldShown, keepHidden, missingRequired, ruleText, settleHidden, shownFields, showWhenProblem, type VisibilityDef,
} from "@/lib/custom-fields/visibility";

type Def = VisibilityDef & { label: string };
const def = (key: string, type = "text", extra: Partial<Def> = {}): Def => ({ key, type, label: key, ...extra });

const kind = def("kind", "select", { options: ["Resident", "NRI", "OCI"], label: "Client type" });
const country = def("country", "select", { options: ["UAE", "USA"], showWhen: { field: "kind", in: ["NRI", "OCI"] } });
const ssn = def("ssn", "text", { showWhen: { field: "country", in: ["USA"] } });
const defs = [kind, country, ssn];
const keys = (list: VisibilityDef[], values: Record<string, unknown> | null) => shownFields(list, values).map((d) => d.key);

describe("isFieldShown", () => {
  it("always shows a field with no rule", () => {
    expect(isFieldShown(kind, null, defs)).toBe(true);
    expect(isFieldShown(def("x", "text", { showWhen: null }), {}, defs)).toBe(true);
  });

  it("shows a field only while its controller holds one of the values", () => {
    expect(isFieldShown(country, {}, defs)).toBe(false);
    expect(isFieldShown(country, { kind: "Resident" }, defs)).toBe(false);
    expect(isFieldShown(country, { kind: "OCI" }, defs)).toBe(true);
  });

  it("hides a field whose controller is hidden, whatever the controller still holds", () => {
    expect(keys(defs, { kind: "NRI", country: "USA" })).toEqual(["kind", "country", "ssn"]);
    expect(keys(defs, { kind: "Resident", country: "USA" })).toEqual(["kind"]);
  });

  it("reads multi-select, radio and checkbox controllers", () => {
    const multi = def("m", "multiselect", { options: ["a", "b", "c"] });
    const tick = def("t", "checkbox");
    const radio = def("r", "radio", { options: ["y", "n"] });
    const list = [
      multi, tick, radio,
      def("onM", "text", { showWhen: { field: "m", in: ["b"] } }),
      def("onYes", "text", { showWhen: { field: "t", in: ["true"] } }),
      def("onNo", "text", { showWhen: { field: "t", in: ["false"] } }),
      def("onR", "text", { showWhen: { field: "r", in: ["y"] } }),
    ];
    expect(keys(list, { m: ["a", "b"], t: true, r: "y" })).toEqual(["m", "t", "r", "onM", "onYes", "onR"]);
    expect(keys(list, { m: ["a"], r: "n" })).toEqual(["m", "t", "r", "onNo"]);
  });

  it("fails open on a missing controller, a free-text one, removed options or a bad rule", () => {
    expect(isFieldShown(country, {}, [country])).toBe(true);
    expect(isFieldShown(country, {}, [def("kind", "text"), country])).toBe(true);
    expect(isFieldShown(country, { kind: "Resident" }, [{ ...kind, options: ["Resident"] }, country])).toBe(true);
    expect(isFieldShown(def("x", "text", { showWhen: {} as any }), {}, defs)).toBe(true);
  });

  it("fails open on a loop, and still decides fields hanging off it", () => {
    const opts = { options: ["1", "2"] };
    const a = def("a", "select", { ...opts, showWhen: { field: "b", in: ["1"] } });
    const b = def("b", "select", { ...opts, showWhen: { field: "a", in: ["1"] } });
    const c = def("c", "text", { showWhen: { field: "a", in: ["1"] } });
    const self = def("s", "select", { ...opts, showWhen: { field: "s", in: ["1"] } });
    expect(keys([a, b, c, self], {})).toEqual(["a", "b", "s"]);
    expect(keys([a, b, c, self], { a: "1" })).toEqual(["a", "b", "c", "s"]);
  });
});

describe("saving", () => {
  it("does not ask for a required field that is hidden", () => {
    const list = [kind, { ...country, required: true }].map((d) => ({ required: false, ...d }));
    expect(missingRequired(list, { kind: "Resident" })).toBeNull();
    expect(missingRequired(list, { kind: "NRI" })?.key).toBe("country");
    expect(missingRequired(list, { kind: "NRI", country: "UAE" })).toBeNull();
  });

  it("sends a hidden field's saved value, and nothing when it was never saved", () => {
    expect(settleHidden(defs, { kind: "Resident", country: "UAE" }, { kind: "NRI", country: "USA", ssn: "1" }))
      .toEqual({ kind: "Resident", country: "USA", ssn: "1" });
    expect(settleHidden(defs, { kind: "Resident", country: "UAE" })).toEqual({ kind: "Resident" });
    expect(settleHidden(defs, { kind: "NRI", country: "UAE" })).toEqual({ kind: "NRI", country: "UAE" });
  });

  it("keeps a hidden field the request left out; a shown one is cleared as before", () => {
    const held = { kind: "NRI", country: "USA", ssn: "1" };
    expect(keepHidden(defs, { kind: "Resident" }, { kind: "Resident" }, held)).toEqual({ kind: "Resident", country: "USA", ssn: "1" });
    expect(keepHidden(defs, { kind: "NRI" }, { kind: "NRI" }, held)).toEqual({ kind: "NRI", ssn: "1" });
    // A hidden checkbox left out arrives as false.
    const tick = def("tick", "checkbox", { showWhen: { field: "kind", in: ["NRI"] } });
    expect(keepHidden([kind, tick], { kind: "Resident", tick: false }, { kind: "Resident" }, { tick: true })).toEqual({ kind: "Resident", tick: true });
    // An explicit write is honoured.
    expect(keepHidden(defs, { kind: "Resident", country: "UAE" }, { kind: "Resident", country: "UAE" }, held).country).toBe("UAE");
  });
});

describe("setting a rule", () => {
  it("offers only fields with fixed answers, never itself or a loop", () => {
    const list = [...defs, def("t", "checkbox"), def("empty", "select", { options: [] })];
    expect(controllerChoices(list, null).map((d) => d.key)).toEqual(["kind", "country", "t"]);
    expect(controllerChoices(list, "kind").map((d) => d.key)).toEqual(["t"]);
  });

  it("explains what is wrong with a rule", () => {
    const problem = (field: string, answers: string[], self: string | null = "x") => showWhenProblem({ field, in: answers }, self, defs);
    expect(problem("kind", ["NRI"])).toBeNull();
    expect(problem("kind", ["NRI"], "kind")).toMatch(/itself/);
    expect(problem("country", ["USA"], "kind")).toMatch(/depend on each other/);
    expect(problem("gone", ["NRI"])).toMatch(/Pick a field/);
    expect(problem("ssn", ["1"])).toMatch(/needs a dropdown/);
    expect(problem("kind", [])).toMatch(/at least one/);
    expect(problem("kind", ["Martian"])).toMatch(/no longer an option/);
  });

  it("describes the rule for the list", () => {
    expect(ruleText(country, defs)).toBe("When Client type is NRI, OCI");
    expect(ruleText(kind, defs)).toBeNull();
    expect(ruleText(country, [country])).toBeNull();
    const tick = def("t", "checkbox", { label: "Has a will" });
    expect(ruleText(def("x", "text", { showWhen: { field: "t", in: ["true"] } }), [tick])).toBe("When Has a will is Yes");
  });
});
