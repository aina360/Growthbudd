"use client";

/** The family's address boxes, shared by New family and the family's Details. */

import { PincodeHint } from "@/components/investors/PincodeHint";
import { usePincodeAutofill } from "@/components/investors/usePincodeAutofill";
import type { FamilyAddressForm } from "@/lib/families/address";

const inputCls = "w-full border rounded-md px-3 py-2 text-sm bg-background";

export function FamilyAddressFields({
  value,
  onChange,
}: {
  value: FamilyAddressForm;
  onChange: (next: (prev: FamilyAddressForm) => FamilyAddressForm) => void;
}) {
  const pin = usePincodeAutofill(value, (set) => onChange((a) => ({ ...a, ...set })));
  const set = (k: keyof FamilyAddressForm, v: string) => onChange((a) => ({ ...a, [k]: v }));
  const box = (k: keyof FamilyAddressForm, label: string, max: number) => (
    <label className="block">
      <div className="text-xs font-medium mb-1">{label}</div>
      <input value={value[k]} onChange={(e) => set(k, e.target.value)} maxLength={max} className={inputCls} />
    </label>
  );
  return (
    <div className="space-y-3">
      {box("line1", "Address", 300)}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {box("city", "City", 80)}
        {box("state", "State", 80)}
        <label className="block">
          <div className="text-xs font-medium mb-1">Pincode</div>
          <input
            value={value.pincode}
            onChange={(e) => set("pincode", e.target.value.replace(/\D/g, "").slice(0, 6))}
            inputMode="numeric"
            className={inputCls}
          />
        </label>
        {box("country", "Country", 60)}
      </div>
      <PincodeHint status={pin.status} suggestState={pin.suggestState} onUseState={pin.acceptState} />
    </div>
  );
}
