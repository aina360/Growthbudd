/**
 * The health score's items in words a person uses — no column names, no
 * "30mo" — for "Needs attention" on the client page (Design B). The score and
 * its points are unchanged (lib/investors/health).
 */
/** Plain wording for a health item (the score and points are unchanged). */
export function plainFactor<F extends { key: string; label: string; why: string }>(f: F): F {
  const months = (label: string) => label.replace(/(\d+)mo\b/, (_, n) => `${n} ${n === "1" ? "month" : "months"}`);
  const days = (label: string) => label.replace(/^(\d+)d since/, (_, n) => `${n} days since`);
  switch (f.key) {
    case "contact":
      return {
        ...f,
        label: days(f.label),
        why: f.label === "No contact recorded" ? "Log a call, visit or meeting, or send an email or WhatsApp" : f.why,
      };
    case "dormant":
      return { ...f, label: months(f.label).replace(/^Dormant /, "No transaction for "), why: "Nothing bought or redeemed in that time" };
    default:
      return { ...f, label: months(f.label) };
  }
}
