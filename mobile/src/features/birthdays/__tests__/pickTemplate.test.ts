jest.mock("../../../api/client", () => ({ api: { get: jest.fn(), post: jest.fn() } }));
import { pickBirthdayTemplate } from "../api";

describe("pickBirthdayTemplate", () => {
  it("prefers the WhatsApp birthday template", () => {
    expect(pickBirthdayTemplate([
      { key: "birthday_wish", channel: "email", name: "Birthday" },
      { key: "bday_wa", channel: "whatsapp", name: "Happy Birthday" },
      { key: "sip_reminder", channel: "whatsapp", name: "SIP" },
    ])?.key).toBe("bday_wa");
  });
  it("falls back to email, and to nothing", () => {
    expect(pickBirthdayTemplate([{ key: "birthday_wish", channel: "email", name: "B" }])?.channel).toBe("email");
    expect(pickBirthdayTemplate([{ key: "sip", channel: "whatsapp", name: "SIP" }])).toBeNull();
    expect(pickBirthdayTemplate(undefined)).toBeNull();
  });
});
