/**
 * The client form's nominee and referral rows, and its answer to a PAN already
 * in the CRM — the web's rules (NomineeSchema, ReferralSchema, the
 * nomineeIdentityNumber layout, POST /api/investors' 409 `existing`).
 */

jest.mock("../../../api/client", () => ({ api: { get: jest.fn(() => Promise.reject({ status: 404 })) } }));
jest.mock("../../../lib/offlineQueue", () => ({ queuedPost: jest.fn(), queuedPatch: jest.fn() }));
jest.mock("../PanExistsNotice", () => ({ PanExistsNotice: () => null }));
jest.mock("../ExistingClientNotice", () => ({ ExistingClientNotice: () => null }));
let mockIdentity = false;
jest.mock("../firm-flags", () => ({ nomineeIdentityLayout: () => mockIdentity, firmFlag: () => mockIdentity }));

import {
  applyReferralPicks, decodeReferralPick, encodeReferralPick, existingFrom409, nomineeBody, nomineeRowsError, referralBody, referralRow,
} from "../client-form";
import { investorForm } from "../../forms/investors";

const ID = "6f1c2a0e-3b7d-4c55-9a1e-0d2f4b8c9e11";
const LEAD = "0b8f5d1e-2a3c-4d5e-8f90-123456789abc";
const base = () => ({ ...(investorForm.initial as (p: Record<string, string>) => any)({}), name: "Asha Shah", pan: "ABCDE1234F" });

describe("nominee rows", () => {
  it("sends Aadhaar (last 4), the identity type and what the nominee already holds", () => {
    expect(nomineeBody({
      name: " Ravi ", relation: "Son", pan: "abcde1234f", sharePct: "50", aadhaarLast4: "1234", idType: "PAN Card",
      panDocKey: "kyc/a.pdf", panDocName: "a.pdf", panDocMime: "application/pdf", panDocSize: 2048, aadhaarDocKey: "kyc/b.jpg",
    })).toEqual({
      name: "Ravi", relation: "Son", dob: undefined, mobile: undefined, pan: "ABCDE1234F", idType: "PAN Card", sharePct: 50,
      aadhaarLast4: "1234", panDocKey: "kyc/a.pdf", panDocName: "a.pdf", panDocMime: "application/pdf", panDocSize: 2048,
      aadhaarDocKey: "kyc/b.jpg", aadhaarDocName: undefined, aadhaarDocMime: undefined, aadhaarDocSize: undefined,
    });
  });

  it("never sends what the server's schema would refuse", () => {
    const b = nomineeBody({ name: "X", idType: "Ration card", aadhaarLast4: "12", panDocSize: "big" });
    expect(b.idType).toBeUndefined();
    expect(b.aadhaarLast4).toBeUndefined();
    expect(b.panDocSize).toBeUndefined();
  });

  it("says what is wrong before Save", () => {
    expect(nomineeRowsError([{ name: "A", aadhaarLast4: "12" }], false)).toMatch(/last 4 digits/);
    expect(nomineeRowsError([{ name: "A", pan: "MH1420110062821X" }], true)).toMatch(/Identity Number can be 15/);
    expect(nomineeRowsError([{ name: "", aadhaarLast4: "1" }, { name: "B", aadhaarLast4: "9876" }], false)).toBeNull();
  });
});

describe("referral rows", () => {
  it("a pick fills the row and links it; typing over the name unlinks it", () => {
    const raw = encodeReferralPick("client", { id: ID, name: "Asha Shah", phone: "+919800000000", email: null });
    expect(decodeReferralPick(raw)).toEqual({ kind: "client", id: ID, name: "Asha Shah", phone: "+919800000000", email: null });
    const picked = applyReferralPicks([{ name: "as", email: "typed@x.in", _client: raw, _lead: "" }])!;
    expect(picked[0]).toMatchObject({ name: "Asha Shah", kind: "client", refId: ID, mobile: "+919800000000", email: "typed@x.in", _client: "" });
    expect(applyReferralPicks(picked)).toBeNull(); // nothing more to do
    const retyped = applyReferralPicks([{ ...picked[0], name: "Asha S" }])!;
    expect(retyped[0]).toMatchObject({ name: "Asha S", kind: "", refId: "" });
  });

  it("the client being edited is never their own referral", () => {
    const raw = encodeReferralPick("client", { id: ID, name: "Me" });
    expect(applyReferralPicks([{ name: "", _client: raw }], ID)![0]).toMatchObject({ name: "", _client: "" });
    expect(applyReferralPicks([{ name: "", _client: raw }], ID)![0].kind).toBeUndefined();
  });

  it("sends kind + refId only together and only for a real id", () => {
    expect(referralBody({ name: "Lead L", kind: "lead", refId: LEAD, _lead: "", _pickedName: "Lead L" })).toEqual({
      name: "Lead L", relation: undefined, mobile: undefined, email: undefined, note: undefined, kind: "lead", refId: LEAD,
    });
    expect(referralBody({ name: "Typed", kind: "", refId: "" }).kind).toBeUndefined();
    expect(referralBody({ name: "Bad", kind: "client", refId: "nope" }).refId).toBeUndefined();
  });

  it("a saved, picked referral stays linked when the edit form opens", () => {
    const row = referralRow({ name: "Asha Shah", kind: "client", refId: ID });
    expect(applyReferralPicks([row])).toBeNull();
  });
});

describe("the client form", () => {
  it("posts nominees with Aadhaar and referrals with their link", () => {
    mockIdentity = false;
    const body = investorForm.buildBody({
      ...base(),
      nominees: [{ name: "Ravi", relation: "Son", pan: "", aadhaarLast4: "4321", sharePct: "100", idType: "" }],
      referrals: [{ name: "Lead L", kind: "lead", refId: LEAD, _pickedName: "Lead L", _client: "", _lead: "" }, { name: "", relation: "x" }],
    }, {});
    expect(body.nominees).toEqual([expect.objectContaining({ name: "Ravi", aadhaarLast4: "4321", sharePct: 100, idType: undefined })]);
    expect(body.referrals).toEqual([expect.objectContaining({ name: "Lead L", kind: "lead", refId: LEAD })]);
  });

  it("shows Identity Type + Number and no Aadhaar on a firm with the identity layout", () => {
    const nomineeField = investorForm.sections!.flatMap((s) => s.fields).find((f) => f.key === "nominees")!;
    const visible = () => nomineeField.itemFields!.filter((f) => !f.visibleIf || f.visibleIf({})).map((f) => f.label);
    mockIdentity = false;
    expect(visible()).toEqual(expect.arrayContaining(["PAN", "Aadhaar no"]));
    expect(visible()).not.toContain("Identity Type");
    mockIdentity = true;
    expect(visible()).toEqual(expect.arrayContaining(["Identity Type", "Identity Number"]));
    expect(visible()).not.toEqual(expect.arrayContaining(["Aadhaar no"]));
    expect(visible()).not.toContain("PAN");
    mockIdentity = false;
  });

  it("derive links a picked referral", () => {
    const raw = encodeReferralPick("lead", { id: LEAD, name: "Lead L", phone: "98", email: "l@x.in" });
    const out = investorForm.derive!({ ...base(), referrals: [{ name: "", _lead: raw }] });
    expect(out?.referrals?.[0]).toMatchObject({ name: "Lead L", kind: "lead", refId: LEAD, mobile: "98", email: "l@x.in" });
  });

  it("answers a 409 with the client to bring back, and leaves a bare 409 to the plain message", () => {
    expect(existingFrom409({ error: "x", existing: { id: ID, name: "Asha", state: "trash" } })).toEqual({ id: ID, name: "Asha", state: "trash" });
    expect(existingFrom409({ error: "x", existing: { id: null, name: null, state: "active" } })).toEqual({ id: null, name: null, state: "active" });
    expect(existingFrom409({ error: "investor with this PAN already exists" })).toBeNull();
    const ctx: any = { router: {}, params: {}, post: jest.fn(), form: {}, dismiss: jest.fn() };
    expect(investorForm.on409!({ error: "In the Trash", existing: { id: ID, name: "Asha", state: "trash" } }, ctx)).not.toBeNull();
    expect(investorForm.on409!({ error: "investor with this PAN already exists" }, ctx)).toBeNull();
  });
});
