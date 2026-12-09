/**
 * New task for a firm with the request table (flag taskRequestTable): the
 * request is a row for the client, the title and sub-tasks follow it, and the
 * POST carries request.lines; collaborators go along, never the assignee.
 */
import React from "react";
import { create, act, type ReactTestRenderer } from "react-test-renderer";

const mockPost = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), replace: jest.fn(), push: jest.fn() }) }));
jest.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: [] }), useQueryClient: () => ({ invalidateQueries: jest.fn() }) }));
jest.mock("@expo/vector-icons", () => ({ Feather: () => null }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("@react-native-community/datetimepicker", () => () => null);
jest.mock("../../../components/ui/ScreenHeader", () => ({ ScreenHeader: () => null }));
jest.mock("../../../components/ui/BottomSheet", () => ({ BottomSheet: () => null }));
jest.mock("../../../components/ui/SearchBar", () => ({ SearchBar: () => null }));
jest.mock("../../../components/ui/Chip", () => {
  const React = require("react");
  return { Chip: (p: any) => React.createElement("Chip", p) };
});
jest.mock("../../../components/ui/Text", () => {
  const React = require("react");
  return { Text: (p: any) => React.createElement("Text", p, p.children) };
});
jest.mock("../../../components/ui/Button", () => {
  const React = require("react");
  return { Button: (p: any) => React.createElement("Button", p, p.children) };
});
jest.mock("../../../components/ui/TextField", () => {
  const React = require("react");
  return { TextField: (p: any) => React.createElement("TextField", p, p.children) };
});
jest.mock("../../../components/ui/SelectField", () => {
  const React = require("react");
  return { SelectField: (p: any) => React.createElement("SelectField", p, p.children) };
});
jest.mock("../../../components/ui/Segmented", () => {
  const React = require("react");
  return { Segmented: (p: any) => React.createElement("Segmented", p, p.children) };
});
jest.mock("../../../api/me", () => ({ useMe: () => ({ data: { user: { id: "u1" }, license: { featureFlags: { taskRequestTable: true } } }, isFetched: true }) }));
jest.mock("../../team/api", () => ({ useTeam: () => ({ data: { rows: [{ id: "u1", name: "Me", status: "active" }, { id: "u2", name: "Ravi", status: "active" }] } }) }));
jest.mock("../../meetings/api", () => ({ useMeetings: () => ({ data: { meetings: [] } }) }));
jest.mock("../../search/api", () => ({ useSearch: () => ({ data: null }) }));
jest.mock("../../proposals/api", () => ({ useSchemeSearch: () => ({ data: null }) }));
jest.mock("../../../lib/toast", () => ({ toast: { success: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock("../../../api/client", () => ({ api: { get: jest.fn(() => new Promise(() => {})), post: (...a: any[]) => mockPost(...a), upload: jest.fn() } }));
jest.mock("../../../lib/bulkStorage", () => ({ bulkGet: async () => null, bulkSet: async () => {}, bulkDelete: async () => {} }));
jest.mock("../../forms/task-prefs", () => {
  const real = jest.requireActual("../../forms/task-prefs");
  return { ...real, loadTaskPrefs: async () => null, saveTaskPrefs: jest.fn() };
});

import { NewTaskScreen } from "../NewTaskScreen";
import { CollaboratorPicker } from "../CollaboratorPicker";

(global as any).IS_REACT_ACT_ENVIRONMENT = true;
jest.setTimeout(30_000);

const find = (r: ReactTestRenderer, type: string, label: string) => r.root.find((n) => (n.type as any) === type && n.props.label === label);
const radio = (r: ReactTestRenderer, label: string) =>
  r.root.findAll((n) => n.props.accessibilityRole === "radio" && typeof n.props.onPress === "function")
    .find((n) => n.findAll((c) => (c.type as any) === "Text" && c.props.children === label).length > 0)!;

describe("New task — request table and collaborators", () => {
  it("posts the rows as request.lines, with the title and sub-tasks they bring", async () => {
    mockPost.mockResolvedValueOnce({ id: "t1" });
    let r!: ReactTestRenderer;
    await act(async () => { r = create(<NewTaskScreen params={{ relatedInvestorId: "11111111-1111-4111-8111-111111111111", name: "Asha Patel" }} />); });
    await act(async () => {});
    await act(async () => { radio(r, "Non-financial").props.onPress(); });
    await act(async () => { find(r, "SelectField", "Request").props.onChange("kyc_renewal"); });
    await act(async () => { find(r, "SelectField", "KYC").props.onChange("online"); });
    expect(find(r, "TextField", "What needs doing").props.value).toBe("Online KYC — Asha Patel");
    // Ravi works on it too; "me" (the assignee) is never also a collaborator.
    const when = r.root.find((n) => typeof n.props.accessibilityLabel === "string" && n.props.accessibilityLabel.startsWith("When & who") && typeof n.props.onPress === "function");
    await act(async () => { when.props.onPress(); });
    await act(async () => { r.root.findByType(CollaboratorPicker).props.onChange(["u2", "u1"]); });
    await act(async () => { await find(r, "Button", "Create task").props.onPress(); });
    const [path, body] = mockPost.mock.calls[0];
    expect(path).toBe("/api/tasks");
    expect(body.type).toBe("kyc_renewal");
    expect(body.request).toEqual({ lines: [{ investorId: "11111111-1111-4111-8111-111111111111", investorName: "Asha Patel", requestKey: "kyc_renewal", mode: "online" }] });
    expect(body.relatedInvestorId).toBe("11111111-1111-4111-8111-111111111111");
    expect(body.collaboratorIds).toEqual(["u2"]);
    expect(Array.isArray(body.checklist) && body.checklist.length > 0).toBe(true);
    expect(body.boChannel).toBe("online");
  });

  it("refuses a row that misses what its request needs", async () => {
    mockPost.mockReset();
    let r!: ReactTestRenderer;
    await act(async () => { r = create(<NewTaskScreen params={{ relatedInvestorId: "11111111-1111-4111-8111-111111111111", name: "Asha Patel" }} />); });
    await act(async () => {});
    await act(async () => { radio(r, "Non-financial").props.onPress(); });
    await act(async () => { find(r, "SelectField", "Request").props.onChange("kyc_renewal"); });
    await act(async () => { await find(r, "Button", "Create task").props.onPress(); });
    expect(mockPost).not.toHaveBeenCalled();
    expect(require("../../../lib/toast").toast.error).toHaveBeenCalledWith("Row 1: choose Online KYC or Physical KYC.");
  });
});
