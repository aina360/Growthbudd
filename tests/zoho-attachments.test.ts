import { describe, expect, it } from "vitest";
import {
  chunk,
  contentTypeFor,
  fieldUploadFileId,
  indiaDay,
  isLimitError,
  lookupIds,
  recordLabel,
  safeFileName,
} from "@/lib/imports/zoho/attachments/core";

// Shaped like a real We Care Zoho insurance record (names and ids invented).
const policy = {
  id: "900000000000000100",
  Name: "PVT CAR",
  Policy_No: "D000000001",
  Login_Date: "2026-12-16",
  Owner: { name: "Staff One", id: "900000000000000001", email: "staff@example.com" },
  Client_Name: { name: "Client A", id: "900000000000000200" },
  Policy_Upload: [
    {
      id: "900000000000000101",
      File_Name__s: "policy.pdf",
      File_Id__s: "06usoa0921d34cb0a4",
      Owner__s: { name: "Staff One", id: "900000000000000001" },
      Created_By__s: { name: "Staff One", id: "900000000000000001" },
    },
  ],
  $layout_id: { name: "Standard", id: "900000000000000002" },
};

describe("Zoho attachments — where a file belongs", () => {
  it("reads the record's client link, not its owner or layout", () => {
    expect(lookupIds(policy)).toEqual(["900000000000000200"]);
  });

  it("reads the client field first when a record links several people", () => {
    const rec = { Nominee: { name: "N", id: "900000000000000300" }, Contact_Name: { name: "C", id: "900000000000000400" } };
    expect(lookupIds(rec)[0]).toBe("900000000000000400");
  });

  it("labels the file with the Zoho record it came from", () => {
    expect(recordLabel("Insurance", policy)).toBe("Insurance · PVT CAR · D000000001 · 2026-12-16");
    expect(recordLabel("Events", { Event_Title: "SIP review", Start_DateTime: "2026-12-10T11:00:00+05:30" })).toBe(
      "Meeting · SIP review · 2026-12-10"
    );
    expect(recordLabel("Insurance", null)).toBe("Insurance");
  });

  it("finds an upload-field file by its attachment row id", () => {
    expect(fieldUploadFileId(policy, "900000000000000101")).toBe("06usoa0921d34cb0a4");
    expect(fieldUploadFileId(policy, "900000000000000999")).toBeNull();
  });
});

describe("Zoho attachments — files and limits", () => {
  it("keeps a file name safe for storage", () => {
    expect(safeFileName("PAN CARD.jpeg")).toBe("PAN CARD.jpeg");
    expect(safeFileName("a/b\\c:d?.pdf")).toBe("a_b_c_d_.pdf");
    expect(safeFileName("")).toBe("attachment");
  });

  it("names the content type when Zoho sends a generic one", () => {
    expect(contentTypeFor("x.pdf", "application/octet-stream")).toBe("application/pdf");
    expect(contentTypeFor("x.JPG", null)).toBe("image/jpeg");
    expect(contentTypeFor("x.bin", "image/png")).toBe("image/png");
    expect(contentTypeFor("x.unknown", "")).toBe("application/octet-stream");
  });

  it("recognises Zoho's API-limit answers", () => {
    expect(isLimitError(429, {})).toBe(true);
    expect(isLimitError(400, { code: "LIMIT_EXCEEDED" })).toBe(true);
    expect(isLimitError(400, { code: "INVALID_DATA" })).toBe(false);
  });

  it("resets the day at India midnight", () => {
    expect(indiaDay(new Date("2026-12-17T18:29:00Z"))).toBe("2026-12-17");
    expect(indiaDay(new Date("2026-12-17T18:31:00Z"))).toBe("2026-12-18");
  });

  it("splits ids into COQL-sized groups", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});
