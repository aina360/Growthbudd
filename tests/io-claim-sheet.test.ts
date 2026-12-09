import { describe, expect, it } from "vitest";
import { claimNoKey, claimNoParts, jobGroup, policyNoKey, sheetClaimStatus } from "@/lib/imports/zoho/io/claim-sheet";
import { IO_MODULES } from "@/lib/imports/zoho/io/run";

describe("claims register import — keys", () => {
  it("claim, additional claim and HPR are different jobs under one claim no.", () => {
    expect(jobGroup("Claim")).toBe("claim");
    expect(jobGroup("additional claim")).toBe("additional");
    expect(jobGroup("HPR Claims")).toBe("hpr");
    expect(jobGroup(null, "supplementary")).toBe("additional");
  });
  it("claim and policy numbers ignore stray spaces; a cell may hold several claim nos.", () => {
    expect(claimNoKey(" 250021048p ")).toBe("250021048P");
    expect(claimNoParts("SR06874975//SR07163891")).toEqual(["SR06874975", "SR07163891"]);
    expect(claimNoParts("NA")).toEqual([]);
    expect(policyNoKey("12-8457-0000000886-02 ")).toBe("12-8457-0000000886-02");
  });
  it("is a module of the importer", () => {
    expect(IO_MODULES as readonly string[]).toContain("IO_Claim_Sheet");
  });
});

describe("claims register import — status", () => {
  it("settled: fully when paid in full, partially when less", () => {
    expect(sheetClaimStatus("settled", "Close", 32459, 32459)).toBe("settled_fully");
    expect(sheetClaimStatus("Settle", "Close", 18862, 18489)).toBe("settled_partially");
    expect(sheetClaimStatus("Pre post call done", "Close", 1000, 1000)).toBe("settled_fully");
  });
  it("closed with nothing paid is withdrawn; rejected and repudiated are rejected", () => {
    expect(sheetClaimStatus("closed", "Close", 4500, 0)).toBe("withdrawn");
    expect(sheetClaimStatus("Rejected", "Close", 500, 0)).toBe("rejected");
    expect(sheetClaimStatus("reputiated", "Close", 500, 0)).toBe("rejected");
  });
  it("open work stays open", () => {
    expect(sheetClaimStatus("Intimated", "Open", null, null)).toBe("claim_intimated");
    expect(sheetClaimStatus("Deficient", "Open", 500, 0)).toBe("query");
    expect(sheetClaimStatus("under process", "Open", 26650, 0)).toBe("under_process");
    expect(sheetClaimStatus("file received", "Open", null, null)).toBe("file_received");
  });
});
