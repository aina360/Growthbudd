/**
 * One bad record must not blank the app: a SafeSection catches its own throw,
 * records it, and re-mounts on Retry; the screen boundary offers Try again /
 * Go home / Share details / Report problem and records the route.
 */
import React from "react";
import { create, act, type ReactTestRenderer } from "react-test-renderer";

const mockReplace = jest.fn();
const mockPost = jest.fn();
const mockRemove = jest.fn();
const mockInvalidate = jest.fn((..._a: any[]) => Promise.resolve());
jest.mock("expo-router", () => ({ router: { replace: (...a: any[]) => mockReplace(...a) }, usePathname: () => "/m/investors/abc" }));
jest.mock("@expo/vector-icons", () => ({ Feather: () => null }));
jest.mock("../ui/Text", () => {
  const React = require("react");
  return { Text: (p: any) => React.createElement("Text", p, p.children) };
});
jest.mock("../../api/queryClient", () => ({ queryClient: { removeQueries: (...a: any[]) => mockRemove(...a), invalidateQueries: (...a: any[]) => mockInvalidate(...a) } }));
jest.mock("../../api/client", () => ({ api: { post: (...a: any[]) => mockPost(...a) } }));
jest.mock("../../lib/sentry", () => ({ captureException: jest.fn() }));

import { SafeSection, ScreenErrorBoundary } from "../ErrorBoundaries";
import { recentErrors, clearErrors, crashReportText, crashReportSubject } from "../../lib/crashLog";

let fail = true;
function Flaky() {
  if (fail) throw new Error("Cannot read properties of undefined (reading 'map')");
  return React.createElement("Text", null, "ok");
}
const texts = (r: ReactTestRenderer) => r.root.findAll((n) => (n.type as any) === "Text").map((n) => [].concat(n.props.children).join(""));
const pressByText = (r: ReactTestRenderer, label: string) => {
  const t = r.root.findAll((n) => (n.type as any) === "Text" && [].concat(n.props.children).join("") === label)[0];
  let p: any = t;
  while (p && !p.props.onPress) p = p.parent;
  return p.props.onPress();
};

beforeEach(() => { clearErrors(); fail = true; jest.spyOn(console, "error").mockImplementation(() => {}); mockReplace.mockClear(); mockPost.mockReset(); });
afterEach(() => (console.error as jest.Mock).mockRestore?.());

describe("SafeSection", () => {
  it("contains a throw, records it, and re-mounts on Retry", () => {
    let r!: ReactTestRenderer;
    act(() => { r = create(React.createElement(SafeSection, { label: "Holdings" }, React.createElement(Flaky))); });
    expect(texts(r)).toContain("Couldn't show Holdings");
    expect(recentErrors()[0].where).toBe("section:Holdings");
    expect(recentErrors()[0].componentStack).toBeTruthy();
    fail = false;
    act(() => { pressByText(r, "Retry"); });
    expect(texts(r)).toContain("ok");
    expect(mockRemove).toHaveBeenCalled();
  });
  it("can render nothing", () => {
    let r!: ReactTestRenderer;
    act(() => { r = create(React.createElement(SafeSection, { fallback: null }, React.createElement(Flaky))); });
    expect(r.toJSON()).toBeNull();
  });
  it("resets itself when resetKeys change", () => {
    let r!: ReactTestRenderer;
    act(() => { r = create(React.createElement(SafeSection, { resetKeys: [1] }, React.createElement(Flaky))); });
    fail = false;
    act(() => { r.update(React.createElement(SafeSection, { resetKeys: [2] }, React.createElement(Flaky))); });
    expect(texts(r)).toContain("ok");
  });
});

describe("ScreenErrorBoundary", () => {
  it("records the route, retries, goes home and files a report", async () => {
    const retry = jest.fn(() => Promise.resolve());
    let r!: ReactTestRenderer;
    await act(async () => { r = create(React.createElement(ScreenErrorBoundary, { error: new Error("boom"), retry })); });
    expect(texts(r)).toContain("Something went wrong");
    expect(recentErrors()[0]).toMatchObject({ where: "screen", route: "/m/investors/abc", message: "boom" });

    act(() => { pressByText(r, "Try again"); });
    expect(retry).toHaveBeenCalledTimes(1);

    jest.useFakeTimers();
    act(() => { pressByText(r, "Go home"); jest.runAllTimers(); });
    jest.useRealTimers();
    expect(mockReplace).toHaveBeenCalledWith("/(app)/(tabs)/home");
    expect(retry).toHaveBeenCalledTimes(2);

    mockPost.mockResolvedValue({ id: "t1" });
    await act(async () => { await pressByText(r, "Report problem"); });
    expect(mockPost).toHaveBeenCalledWith("/api/support/tickets", expect.objectContaining({ category: "bug", subject: expect.stringContaining("boom") }));
    expect(texts(r)).toContain("Reported");
  });
});

describe("crash report text", () => {
  it("carries the message, route and stack, and a bounded subject", () => {
    const e = { id: 1, at: "2026-12-04T00:00:00Z", where: "screen", route: "/home", message: "x".repeat(400), name: "TypeError", stack: "a\nb", componentStack: "in Home" };
    const t = crashReportText(e);
    expect(t).toContain("Where: screen · /home");
    expect(t).toContain("in Home");
    expect(crashReportSubject(e).length).toBeLessThanOrEqual(280);
  });
});
