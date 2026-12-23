/** Residential status — the same values as investors.residency_status. Plain module (both sides). */
export const RESIDENCY_STATUSES = ["indian_resident", "nri", "oci", "pio", "foreign_national"] as const;
export type ResidencyStatus = (typeof RESIDENCY_STATUSES)[number];

export const RESIDENCY_OPTIONS: ReadonlyArray<{ value: ResidencyStatus; label: string }> = [
  { value: "indian_resident", label: "Indian resident" },
  { value: "nri", label: "NRI" },
  { value: "oci", label: "OCI" },
  { value: "pio", label: "PIO" },
  { value: "foreign_national", label: "Foreign national" },
];

export const residencyLabel = (v: string | null | undefined): string =>
  RESIDENCY_OPTIONS.find((o) => o.value === v)?.label ?? "";
