import { afterEach, describe, expect, it, vi } from "vitest";
import { createTeamsMeeting, deleteTeamsMeeting, refreshTeamsToken, TeamsError, teamsAuthUrl } from "@/lib/integrations/teams/graph";
import { hostAddresses, isDirectoryId, isTeamsLink, meetingRequest, teamsStep, teamsSubject } from "@/lib/integrations/teams/rules";

const now = new Date("2026-12-30T10:00:00Z");
const later = new Date("2026-12-31T10:00:00Z");
const base = { status: "scheduled", meetingMode: "online", locationOrLink: null, teamsMeetingId: null, meetingDate: later };

describe("what Teams needs after a meeting is saved", () => {
  it("makes a link only for an online meeting ahead that has none", () => {
    expect(teamsStep(base, false, now)).toBe("create");
    expect(teamsStep({ ...base, locationOrLink: "  " }, false, now)).toBe("create");
    expect(teamsStep({ ...base, locationOrLink: "https://zoom.us/j/1" }, true, now)).toBe("none");
    expect(teamsStep({ ...base, meetingMode: "office" }, false, now)).toBe("none");
    expect(teamsStep({ ...base, status: "completed" }, false, now)).toBe("none");
    expect(teamsStep({ ...base, meetingDate: new Date("2026-12-29T10:00:00Z") }, false, now)).toBe("none");
    expect(teamsStep({ ...base, meetingDate: new Date("nonsense") }, false, now)).toBe("none");
  });
  it("moves it with the meeting, and removes it when called off or no longer online", () => {
    const has = { ...base, teamsMeetingId: "t1", locationOrLink: "https://teams.microsoft.com/l/x" };
    expect(teamsStep(has, true, now)).toBe("update");
    expect(teamsStep(has, false, now)).toBe("none");
    expect(teamsStep({ ...has, status: "completed" }, true, now)).toBe("none");
    expect(teamsStep({ ...has, status: "cancelled" }, false, now)).toBe("delete");
    expect(teamsStep({ ...has, meetingMode: "phone" }, false, now)).toBe("delete");
  });
});

describe("the request", () => {
  it("names only the firm's own addresses as hosts, and keeps clients in the lobby when there is one", () => {
    const hosts = hostAddresses(["A@Firm.in", "b@gmail.com", null, "info@firm.in", "a@firm.in"], "info@firm.in");
    expect(hosts).toEqual(["a@firm.in"]);
    const r = meetingRequest({ subject: "Review", start: later, minutes: 45, hosts });
    expect(r.endDateTime).toBe("2026-12-31T10:45:00.000Z");
    expect(r.participants.attendees).toEqual([{ upn: "a@firm.in", role: "coorganizer" }]);
    expect(r.lobbyBypassSettings.scope).toBe("organization");
    expect(meetingRequest({ subject: "x", start: later, minutes: 30, hosts: [] }).lobbyBypassSettings.scope).toBe("everyone");
  });
  it("reads ids, links and titles", () => {
    expect(isDirectoryId("9c8dbc8e-6019-47f3-95b4-522de4fa02ad")).toBe(true);
    expect(isDirectoryId("firm.onmicrosoft.com")).toBe(true);
    expect(isDirectoryId("../evil")).toBe(false);
    expect(isDirectoryId("a.b/../c")).toBe(false);
    expect(isTeamsLink("https://teams.microsoft.com/l/meetup-join/x")).toBe(true);
    expect(isTeamsLink("https://evil.com/teams.microsoft.com/")).toBe(false);
    expect(teamsSubject(" ", "portfolio_review")).toBe("Portfolio Review");
  });
});

describe("talking to Microsoft", () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status });
  const app = { directoryId: "firm.in", clientId: "c", clientSecret: "s" };

  it("tries again without hosts when Microsoft does not know one", async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(answer(404, { error: { code: "NotFound", message: "user" } }))
      .mockResolvedValueOnce(answer(201, { id: "m1", joinWebUrl: "https://teams.microsoft.com/l/1" }));
    vi.stubGlobal("fetch", f);
    await expect(createTeamsMeeting("tok", { subject: "x", start: later, minutes: 30, hosts: ["a@firm.in"] })).resolves.toEqual({ id: "m1", url: "https://teams.microsoft.com/l/1" });
    expect(JSON.parse(f.mock.calls[1][1].body).participants.attendees).toEqual([]);
  });
  it("does not repeat a refusal that hosts did not cause", async () => {
    const f = vi.fn().mockResolvedValue(answer(403, { error: { code: "Forbidden" } }));
    vi.stubGlobal("fetch", f);
    await expect(createTeamsMeeting("tok", { subject: "x", start: later, minutes: 30, hosts: ["a@firm.in"] })).rejects.toThrow("Forbidden");
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("treats a meeting already gone as removed", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer(404, { error: { code: "NotFound" } })));
    await expect(deleteTeamsMeeting("tok", "m1")).resolves.toBeUndefined();
  });
  it("says when the sign-in has to be done again, without the secret", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer(400, { error: "invalid_grant", error_description: "secret detail" })));
    const err = await refreshTeamsToken(app, "r").catch((e) => e);
    expect(err).toBeInstanceOf(TeamsError);
    expect(err.reconnect).toBe(true);
    expect(err.message).not.toContain("detail");
  });
  it("sends the owner to the firm's own directory", () => {
    const u = new URL(teamsAuthUrl(app, "https://x.in/cb", "st"));
    expect(u.pathname).toBe("/firm.in/oauth2/v2.0/authorize");
    expect(u.searchParams.get("scope")).toContain("OnlineMeetings.ReadWrite");
  });
});
