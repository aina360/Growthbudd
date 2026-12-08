import { describe, expect, it } from "vitest";
import { parseCamsFeed, parseKfintechFeed, systematicLegOf } from "@/lib/integrations/cams-feed-parser";

describe("systematicLegOf — STP legs from the registrar's own words", () => {
  it("CAMS: SO… 'Systematic - To' is the out leg, SI… 'Systematic - From' the in leg", () => {
    expect(systematicLegOf("SO1", "Systematic - To Multi Asset Allocation Fund - Growth-NSE - I", "cams")).toEqual({ type: "stp", direction: "outflow" });
    expect(systematicLegOf("SI0220S", "Systematic - From Balanced Advantage Fund Growth-NSE - Insta", "cams")).toEqual({ type: "stp", direction: "inflow" });
    expect(systematicLegOf("SINELF1", "Systematic - From Bandhan Ultra Short Term Fund-Reg-Growth", "cams")).toEqual({ type: "stp", direction: "inflow" });
    expect(systematicLegOf("SO1TEW", "Systematic Less STT  - To Small Cap Fund - Reg - G", "cams")).toEqual({ type: "stp", direction: "outflow" });
    expect(systematicLegOf("SO5", "Systematic FTI PRIMA FUND - IDCW", "cams")).toEqual({ type: "stp", direction: "outflow" });
  });

  it("a SIP instalment, a switch and an SWP are left to the ordinary rules", () => {
    expect(systematicLegOf("PSIP8", "Systematic-NSE - Instalment No - 30/361", "cams")).toBeNull();
    expect(systematicLegOf("SIN", "Systematic Investment", "cams")).toBeNull();
    expect(systematicLegOf("SO1", "Switchout", "cams")).toBeNull();
    expect(systematicLegOf("R1", "Systematic - ELECTRONIC PAYMENT", "cams")).toBeNull();
  });

  it("KFintech 'S T P In' / 'S T P Out', spacing and all", () => {
    expect(systematicLegOf("R", "S T P Out", "kfin")).toEqual({ type: "stp", direction: "outflow" });
    expect(systematicLegOf("P", "S T P In Pre rejection", "kfin")).toEqual({ type: "stp", direction: "inflow" });
    expect(systematicLegOf("P", "STRIP In", "kfin")).toBeNull();
  });

  it("a CAMS row with no nature still says which way by its code — as a switch", () => {
    expect(systematicLegOf("SO1", "", "cams")).toEqual({ type: "switch", direction: "outflow" });
    expect(systematicLegOf("SI234ES", "", "cams")).toEqual({ type: "switch", direction: "inflow" });
    expect(systematicLegOf("SIN", "", "cams")).toBeNull();
    expect(systematicLegOf("SO1", "", "kfin")).toBeNull();
  });
});

describe("parseCamsFeed with systematicLegs", () => {
  const header = "AMC_CODE|FOLIO_NO|PRODCODE|SCHEME|TRXNTYPE|TRXNNO|TRADDATE|UNITS|AMOUNT|PURPRICE|TRXNSTAT|PAN|TRXN_NATUR";
  const file = [
    header,
    "P|9458668/85|P1|ICICI Prudential Balanced Advantage Fund - Growth|SO1|1703822196|10/16/2026|130.057|10000|76.89|Y|ABCDE1234F|Systematic - To Multi Asset Allocation Fund - Growth-NSE - Instalment",
    "P|9458668/85|P0220S|ICICI Prudential Multi Asset Allocation Fund - Growth|SI0220S|1707404326|10/21/2026|12.929|9999.5|773.43|Y|ABCDE1234F|Systematic - From Balanced Advantage Fund Growth-NSE - Instalment",
  ].join("\n");

  it("reads the 10-character TRXN_NATUR column and stores the legs as an STP out and in", () => {
    const [out, inn] = parseCamsFeed(file, { systematicLegs: true });
    expect(out).toMatchObject({ type: "stp", direction: "outflow", amount: 10000, status: "successful" });
    expect(inn).toMatchObject({ type: "stp", direction: "inflow", amount: 9999.5 });
    expect(out.raw?.desc).toMatch(/^Systematic - To/);
  });

  it("without the flag the file reads as before", () => {
    const rows = parseCamsFeed(file);
    expect(rows.map((r) => r.raw?.desc)).toEqual([undefined, undefined]);
    expect(rows.every((r) => r.direction === "inflow")).toBe(true);
  });

  it("KFintech's STP legs", () => {
    const k = [
      "Folio Number|PAN|Scheme Code|Scheme Name|Transaction Head|Transaction Description|Transaction Number|Transaction Date|Units|Amount|NAV",
      "52434819445|ABCDE1234F|LMCG|LIC Large & Mid cap Fund|P|S T P In|T1|17/11/2026|10.5|24999|2380",
      "52434819445|ABCDE1234F|LULG|LIC Ultra Short Fund|R|S T P Out|T2|17/11/2026|-8.1|-24999|3086",
    ].join("\n");
    const [inn, out] = parseKfintechFeed(k, { systematicLegs: true });
    expect(inn).toMatchObject({ type: "stp", direction: "inflow" });
    expect(out).toMatchObject({ type: "stp", direction: "outflow" });
  });
});
