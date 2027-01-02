"use client";

/**
 * A mobile number: its country code, then the number that country writes.
 * `value` and `onChange` carry the number as the CRM stores it (see lib/phone):
 * ten digits for India, "+<code><number>" for anywhere else. The rest of a
 * form never sees the two parts.
 */
import { useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/Select";
import { COUNTRIES, countryOf, dialOf, INDIA } from "@/lib/phone/countries";
import { joinPhone, nationalDigits, parsePhone, phoneProblem } from "@/lib/phone";
import { cn } from "@/lib/utils";

const OPTIONS = COUNTRIES.map((c) => ({ value: c.dial, label: `${c.name} (+${c.dial})` }));

export function PhoneField({
  value, onChange, id, size = "md", className, disabled, readOnly, required, placeholder, title, autoFocus, autoComplete = "off", onEnter, onEscape,
  "aria-describedby": describedBy, "aria-invalid": invalid, "aria-label": ariaLabel,
}: {
  value: string | null | undefined;
  onChange: (value: string) => void;
  id?: string;
  size?: "sm" | "md";
  className?: string;
  disabled?: boolean;
  readOnly?: boolean;
  required?: boolean;
  /** Shown in place of the country's own example. */
  placeholder?: string;
  title?: string;
  autoFocus?: boolean;
  autoComplete?: string;
  onEnter?: () => void;
  onEscape?: () => void;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  "aria-label"?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState(INDIA);
  /** A code being typed out ("+97…") until it names a country. */
  const [code, setCode] = useState<string | null>(null);
  const [edited, setEdited] = useState(false);
  const [left, setLeft] = useState(false);

  const has = !!value?.trim();
  const parts = parsePhone(value);
  const dial = has ? parts.dial : picked;
  const country = countryOf(dial);
  // A number already on file is only questioned once someone changes it.
  const problem = edited ? phoneProblem(value) : null;

  useEffect(() => { input.current?.setCustomValidity(problem ?? ""); }, [problem]);

  function put(nextDial: string, national: string) {
    setEdited(true);
    setPicked(nextDial);
    setCode(null);
    onChange(joinPhone(nextDial, national));
  }
  function type(text: string) {
    const t = text.trim();
    if (t.startsWith("+") || /^00[1-9]/.test(t)) {
      const d = t.replace(/[^0-9]/g, "").replace(/^00/, "");
      const found = dialOf(d);
      if (found) put(found, nationalDigits(found, d.slice(found.length)));
      else setCode(`+${d.slice(0, 3)}`);
      return;
    }
    // An old entry that fits no country (two numbers in one box) can be shortened as it is.
    if (!/^[0-9]*$/.test(parts.national) && t.length < parts.national.length) { setEdited(true); setCode(null); onChange(t); return; }
    put(dial, nationalDigits(dial, t));
  }

  return (
    <div className={cn("min-w-0", className)}>
      {/* The number comes first in the page so a label around this opens the number, not the country list. */}
      <div className="flex flex-row-reverse gap-1.5">
        <input
          ref={input} id={id} type="tel" inputMode="tel" autoComplete={autoComplete} autoFocus={autoFocus}
          value={code ?? parts.national} disabled={disabled} readOnly={readOnly} required={required} title={title}
          placeholder={placeholder ?? country.example ?? `${country.min === country.max ? country.min : `${country.min}–${country.max}`} digits`}
          aria-describedby={describedBy} aria-invalid={invalid || (left && !!problem) || undefined} aria-label={ariaLabel}
          onChange={(e) => type(e.target.value)}
          onBlur={() => {
            setCode(null);
            // After the click that left the field: the message moves what is below it, and Save would slip from under the pointer.
            setTimeout(() => setLeft(true), 250);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && onEnter) { e.preventDefault(); if (!problem) onEnter(); }
            if (e.key === "Escape" && onEscape) onEscape();
          }}
          className={cn("input-base min-w-0 flex-1 tabular-nums", size === "sm" && "h-8 px-2.5 py-0 text-xs", readOnly && "bg-secondary/40")}
        />
        <Select
          value={dial} options={OPTIONS} triggerText={`+${dial}`} size={size} disabled={disabled || readOnly} className="w-20 shrink-0"
          ariaLabel={`Country code: ${country.name} +${dial}`} searchPlaceholder="Country or code"
          onChange={(d) => { put(d, nationalDigits(d, parts.national)); }}
        />
      </div>
      {left && problem && <p role="alert" className="mt-1 text-xs text-destructive">{problem}</p>}
    </div>
  );
}
