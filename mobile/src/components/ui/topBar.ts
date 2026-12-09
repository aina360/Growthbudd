/**
 * The top bar of the five main tabs (Home · Leads · Clients · Work · More) is a
 * deep shade of the firm's colour — the same idea as the web CRM's sidebar — so
 * it reads as the app's frame, not part of the white content under it. Screens
 * opened from a tab keep a white bar (with a soft shadow) and their own buttons.
 */
import { useBrand } from "../../theme/brand";
import { shade } from "./Gradient";

export function useTopBarColor(): string {
  const { brand } = useBrand();
  return shade(brand, -0.28);
}

export const ON_BAR = "#FFFFFF";
export const ON_BAR_MUTED = "rgba(255,255,255,0.78)";
