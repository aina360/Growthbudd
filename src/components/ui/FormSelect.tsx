"use client";

/**
 * The branded Select inside a plain GET form (a server page cannot pass
 * onChange): it holds the choice and sends it under `name`. Give it a `key` of
 * the default value, so a new page load shows the new one.
 */

import { useState } from "react";
import { Select, type SelectOption } from "./Select";

export function FormSelect({ name, defaultValue, options, className, ariaLabel }: {
  name: string;
  defaultValue: string;
  options: SelectOption[];
  className?: string;
  ariaLabel: string;
}) {
  const [value, setValue] = useState(defaultValue);
  return (
    <>
      <input type="hidden" name={name} value={value} />
      <Select value={value} onChange={setValue} options={options} className={className} ariaLabel={ariaLabel} />
    </>
  );
}
