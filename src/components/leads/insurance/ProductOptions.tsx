/** The <option>s of an insurance product picker, under their line. */
import { LEAD_PRODUCT_GROUPS } from "@/lib/insurance/leads/core";

export function ProductOptions() {
  return LEAD_PRODUCT_GROUPS.map((g) => (
    <optgroup key={g.line} label={g.label}>
      {g.products.map((p) => <option key={p} value={p}>{p}</option>)}
    </optgroup>
  ));
}
