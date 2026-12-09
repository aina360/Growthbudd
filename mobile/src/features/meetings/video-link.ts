/**
 * "Generate video link" — the web Schedule meeting form's ready-to-use Jitsi
 * room (no account or setup): https://meet.jit.si/mfd-<12 random characters>.
 * Choosing it also sets the meeting's mode to Online.
 */

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** A fresh room link. `rand` is injectable for tests. */
export function jitsiLink(rand: () => number = Math.random): string {
  let id = "";
  for (let i = 0; i < 12; i++) id += ALPHABET[Math.floor(rand() * ALPHABET.length) % ALPHABET.length];
  return `https://meet.jit.si/mfd-${id}`;
}

/** A link this button made (so switching it off clears only its own link). */
export const isJitsiLink = (v: unknown): boolean => typeof v === "string" && /^https:\/\/meet\.jit\.si\/mfd-[a-z0-9]{6,}$/i.test(v.trim());
