import { afterEach, describe, expect, it, vi } from "vitest";
import { LOG_ACTIVITY_EVENT, openLogActivity } from "@/lib/activities/contact-log";

describe("openLogActivity", () => {
  afterEach(() => vi.unstubAllGlobals());
  const heard = (run: () => void) => {
    const w = new EventTarget();
    let detail: unknown;
    w.addEventListener(LOG_ACTIVITY_EVENT, (e) => { detail = (e as CustomEvent).detail; });
    vi.stubGlobal("window", w);
    run();
    return detail;
  };

  it("opens on the client whose row it was picked from", () => {
    const subject = { type: "investor" as const, id: "c1", name: "Asha Rao" };
    expect(heard(() => openLogActivity("call", subject))).toEqual({ kind: "call", subject });
  });

  it("opens with the picker when no one is named", () => {
    expect(heard(() => openLogActivity())).toEqual({ kind: "call", subject: undefined });
  });
});
