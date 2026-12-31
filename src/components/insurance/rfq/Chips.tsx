"use client";

import { Button } from "@/components/ui/Button";

/** Tick any of these: covers wanted, covers included. */
export function Chips({ legend, options, value, onChange }: { legend: string; options: string[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((c) => {
          const on = value.includes(c);
          return <Button key={c} size="sm" variant={on ? "primary" : "secondary"} aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== c) : [...value, c])}>{c}</Button>;
        })}
      </div>
    </fieldset>
  );
}
