/** The evening MF summary to Teams: its words, its shape and when it goes (flag dailyBusinessMessage). */
import { meetingsBody, meetingsText } from "@/lib/business/daily-message/meetings";
import { describe, expect, it } from "vitest";
import { birthdayBody, birthdayText, dayBusiness, isDue, isTeamsWebhook, isWebhookUrl, messageHtml, messageText, webhookBody, type BusinessRow } from "@/lib/business/daily-message/core";

const rows: BusinessRow[] = [
  { name: "Asha", lumpsum: 0, sip: 0 },
  { name: "Tarun", lumpsum: 2640000, sip: 0 },
  { name: "Chirag", lumpsum: 1000, sip: 15000 },
  { name: "Nisha", lumpsum: 117000, sip: 0 },
];
const day = dayBusiness("2026-12-30", rows);

describe("daily business message", () => {
  it("reads as the message the firm had from Zoho", () => {
    expect(messageText(day)).toBe([
      "📊 MF Transactions Summary (30/12/2026)", "",
      "Tarun: ₹26,40,000 // ₹0", "Nisha: ₹1,17,000 // ₹0", "Chirag: ₹1,000 // ₹15,000", "Asha: ₹0 // ₹0", "",
      "🧾 Total Lumpsum: ₹27,58,000", "🧾 Total SIP: ₹15,000",
    ].join("\n"));
  });

  it("gives Teams a card and n8n the message as fields", () => {
    const teams = "https://prod-1.westindia.logic.azure.com/workflows/x?sig=y";
    const card = webhookBody(teams, day) as any;
    expect(card.type).toBe("message");
    expect(card.attachments[0].contentType).toBe("application/vnd.microsoft.card.adaptive");
    expect(card.attachments[0].content.body).toHaveLength(7);
    const n8n = webhookBody("https://n8n.firm.in/webhook/x", day);
    expect(n8n).toMatchObject({ date: "2026-12-30", text: messageText(day), totalLumpsum: 2758000, totalSip: 15000 });
    expect(isTeamsWebhook("https://default1.2.environment.api.powerplatform.com/x")).toBe(true);
    expect(isTeamsWebhook("https://logic.azure.com.evil.in/x")).toBe(false);
  });

  it("does not let a name become markup", () => {
    const b = dayBusiness("2026-12-30", [{ name: "<b>A_b*", lumpsum: 1, sip: 0 }]);
    expect(messageHtml(b)).toContain("&lt;b&gt;A_b*");
    expect(JSON.stringify(webhookBody("https://x.logic.azure.com/a", b))).toContain("A\\\\_b\\\\*");
  });

  it("lists birthdays under each RM, clients without one last, and says so when there are none", () => {
    const n8n = "https://n8n.firm.in/webhook/x";
    const list = [{ name: "Asha", rm: null }, { name: "<b>Bina", rm: "Tarun" }, { name: "Chirag", rm: "Nisha" }, { name: "Dev", rm: "Tarun" }];
    expect(birthdayText(list)).toBe([
      "🎉 Today's Birthday List 🎉", "", "Nisha", "1. Chirag", "", "Tarun", "1. <b>Bina", "2. Dev", "", "No RM", "1. Asha",
    ].join("\n"));
    expect(birthdayBody(n8n, "2027-01-02", list)).toMatchObject({
      date: "2027-01-02", count: 4,
      html: "🎉 <b>Today's Birthday List</b> 🎉<br><br><b>Nisha</b><br>1. Chirag<br><br><b>Tarun</b><br>1. &lt;b&gt;Bina<br>2. Dev<br><br><b>No RM</b><br>1. Asha",
    });
    expect(birthdayBody(n8n, "2027-01-02", [])).toMatchObject({ html: "No birthdays today.", text: "No birthdays today.", count: 0 });
    const card = birthdayBody("https://x.logic.azure.com/a", "2027-01-02", [{ name: "A_b", rm: "R*" }]) as any;
    expect(card.attachments[0].content.body.map((l: any) => l.text)).toEqual(["🎉 Today's Birthday List 🎉", "R\\*", "1\\. A\\_b"]);
  });

  it("writes the meetings the way the firm's flow did", () => {
    const m = { day: "2027-01-02", done: [], planned: [{ name: "Review with <A>", rm: "Nisha" }, { name: "Call", rm: null }], free: ["Tarun"] };
    expect(meetingsText(m)).toBe([
      "📌 Summary: Today Completed: 0 | Tomorrow Planned: 2 | Zero Planned: 1", "",
      "✅ Today's Completed Meetings", "No meetings marked Completed for today.", "",
      "🗓️ Tomorrow's Meetings", "👤 Nisha", "1. Review with <A>", "No RM", "1. Call", "",
      "🔴 Zero planned meetings:", "1. Tarun",
    ].join("\n"));
    expect(meetingsBody("https://n8n.firm.in/webhook/x", m).html).toBe([
      "<b>📌 Summary</b>: Today Completed: <b>0</b> | Tomorrow Planned: <b>2</b> | Zero Planned: <b>1</b>", "",
      "<b>✅ Today's Completed Meetings</b>", "No meetings marked Completed for today.", "",
      "<b>🗓️ Tomorrow's Meetings</b>", "<b>👤 Nisha</b>", "1. Review with &lt;A&gt;", "<b>No RM</b>", "1. Call", "",
      "<b>🔴 Zero planned meetings:</b>", "1. Tarun",
    ].join("<br>"));
    const card = meetingsBody("https://x.logic.azure.com/a", { ...m, free: [] }) as any;
    const lines = card.attachments[0].content.body.map((l: any) => l.text);
    expect(lines).toContain("1\\. Call");
    expect(lines.join()).not.toContain("Zero planned meetings");
  });

  it("takes only a plain https address", () => {
    expect(isWebhookUrl("https://n8n.firm.in/webhook/x")).toBe(true);
    for (const u of ["http://n8n.firm.in/x", "https://a:b@n8n.firm.in/x", "ftp://x", "nonsense"]) expect(isWebhookUrl(u)).toBe(false);
  });

  it("goes once a day, from its time in India, and stops after three failures", () => {
    const at = (t: string) => new Date(`2026-12-30T${t}:00+05:30`);
    const c = { url: "https://n8n.firm.in/x", sendAt: "18:30" };
    expect(isDue(c, at("18:29"))).toBe(false);
    expect(isDue(c, at("18:30"))).toBe(true);
    expect(isDue({ ...c, doneFor: "2026-12-30" }, at("19:00"))).toBe(false);
    expect(isDue({ ...c, doneFor: "2026-12-29" }, at("19:00"))).toBe(true);
    expect(isDue({ ...c, failed: { day: "2026-12-30", tries: 2, error: "x" } }, at("19:00"))).toBe(true);
    expect(isDue({ ...c, failed: { day: "2026-12-30", tries: 3, error: "x" } }, at("19:00"))).toBe(false);
    expect(isDue({ ...c, failed: { day: "2026-12-29", tries: 3, error: "x" } }, at("19:00"))).toBe(true);
  });
});
