/** Where someone clocked in or out (firm flag "attendanceLocation"). Pure; tested. */

export const ATTENDANCE_LOCATION_FLAG = "attendanceLocation";

/** A map link for a punch, or null when the phone or browser gave no location. */
export function mapLink(lat: unknown, lng: unknown): string | null {
  if (lat == null || lng == null || lat === "" || lng === "") return null;
  const y = Number(lat), x = Number(lng);
  if (!Number.isFinite(y) || !Number.isFinite(x) || Math.abs(y) > 90 || Math.abs(x) > 180 || (y === 0 && x === 0)) return null;
  return `https://www.google.com/maps/search/?api=1&query=${y},${x}`;
}
