/**
 * The "collect details" form, filled from the client record. The record is the
 * current truth: it beats what was captured at onboarding, or saving the form
 * would write an older value back over a later edit on the client page.
 * The reverse of mapKycFieldsToInvestorUpdate (kyc-fields.ts).
 */
import { canNominate } from "@/lib/investors/client-types";
import type { KycField } from "./kyc-fields";

const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

const GENDER: Record<string, string> = { M: "Male", F: "Female", O: "Other" };
const RESIDENCY: Record<string, string> = {
  indian_resident: "Resident Individual",
  nri: "Non-Resident Indian (NRI)",
  oci: "Overseas Citizen of India (OCI)",
  pio: "Person of Indian Origin (PIO)",
  foreign_national: "Foreign National",
};
const GUARDIAN_RELATION: Record<string, string> = {
  father: "Father",
  mother: "Mother",
  court_appointed: "Court-appointed Guardian",
};
const NOMINEES_ON_FORM = 3;

/** Only what a record holds; a blank column sets nothing. `show` drops what the licence hides. */
export function kycValuesFromClient(
  inv: any,
  show: { bank?: boolean; nominee?: boolean } = {},
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!inv) return out;
  const put = (key: string, value: unknown) => {
    const s = value == null ? "" : String(value).trim();
    if (s) out[key] = s;
  };

  put("name_as_per_pan", inv.nameAsPerPan);
  // A minor's or PAN-less client's stored key is not a PAN.
  const pan = String(inv.pan ?? "").toUpperCase();
  if (PAN_RE.test(pan)) put("pan", pan);
  put("dob", inv.dob);
  put("gender", GENDER[inv.gender] ?? inv.gender);
  put("marital_status", inv.maritalStatus);
  put("mother_name", inv.motherName);
  put("birth_place", inv.birthPlace);
  if (inv.aadhaarLast4) put("aadhaar", `XXXX XXXX ${inv.aadhaarLast4}`);
  put("occupation", inv.occupation);
  put("income_range", inv.incomeRange);
  put("tax_status", inv.taxStatus);
  put("residency_status", RESIDENCY[inv.residencyStatus]);
  put("mode_of_holding", inv.modeOfHolding);
  put("mobile_relation", inv.mobileRelation);
  put("email", inv.email);
  put("mobile", inv.phone);
  put("second_holder_name", [inv.secondHolderFirstName, inv.secondHolderLastName].filter(Boolean).join(" "));

  put("address_line1", inv.address?.line1);
  put("address_city", inv.address?.city);
  put("address_state", inv.address?.state);
  put("address_pincode", inv.address?.pincode);
  put("address_country", inv.address?.country);

  if (show.bank !== false) {
    const bank = inv.bankAccounts?.[0] ?? {};
    put("bank_name", bank.bankName ?? inv.bankName);
    put("bank_ifsc", bank.ifsc ?? inv.bankIfsc);
    put("bank_account_number", bank.accountMasked ?? inv.bankAccountNumberMasked);
    put("bank_account_type", bank.accountType);
  }

  const type = inv.typeDetails ?? {};
  put("guardian_name", type.guardian?.name);
  put("guardian_pan", type.guardian?.pan);
  put("guardian_relationship", GUARDIAN_RELATION[type.guardian?.relation]);
  put("country_of_residence", type.nri?.countryOfResidence);
  put("overseas_address", type.nri?.overseasAddress);
  put("date_of_incorporation", type.entity?.formedOn);
  put("place_of_registration", type.entity?.placeOfIncorporation);
  put("authorised_person_name", type.signatories?.[0]?.name);
  put("authorised_person_pan", type.signatories?.[0]?.pan);
  put("ubo_name", type.ubos?.[0]?.name);
  put("ubo_pan", type.ubos?.[0]?.pan);

  if (show.nominee !== false && canNominate(inv.investorCategory)) {
    const nominees: any[] = inv.nominees?.length
      ? inv.nominees
      : inv.nomineeName
        ? [{ name: inv.nomineeName, relation: inv.nomineeRelation, dob: inv.nomineeDob }]
        : [];
    if (nominees.length) {
      out.nomination_choice = "Yes — I want to nominate (fill nominee details below)";
      // The form holds three. With more on file it shows none, so saving leaves the list alone.
      if (nominees.length <= NOMINEES_ON_FORM) {
        out.nominee_count = String(nominees.length);
        nominees.forEach((n, i) => {
          put(`nominee_${i + 1}_name`, n.name);
          put(`nominee_${i + 1}_relation`, n.relation);
          put(`nominee_${i + 1}_dob`, n.dob);
          put(`nominee_${i + 1}_allocation`, n.sharePct);
        });
      }
    } else if (type.nominationOptOut) {
      out.nomination_choice = "No — I do not wish to nominate";
    }
  }
  return out;
}

const last4 = (s: string | undefined) => (s ?? "").replace(/\D/g, "").slice(-4);

/** The record over what was captured at onboarding. */
export function mergeKycPrefill(
  captured: Record<string, string>,
  record: Record<string, string>,
): Record<string, string> {
  const out = { ...captured };
  // The record's nomination replaces the captured one as a whole, never nominee by nominee.
  if (record.nomination_choice) {
    for (const key of Object.keys(out)) if (key.startsWith("nominee_")) delete out[key];
  }
  for (const [key, value] of Object.entries(record)) {
    // The record keeps four digits; the captured number stands while they agree.
    const shortened = key === "aadhaar" || key === "bank_account_number";
    if (shortened && last4(captured[key]) === last4(value)) continue;
    out[key] = value;
  }
  return out;
}

/** "SINGLE" on file is the "Single" option; a value no option matches is kept as it is. */
export function matchSelectOptions(values: Record<string, string>, fields: KycField[]): Record<string, string> {
  const plain = (s: string) => s.toLowerCase().replace(/[_\s]+/g, " ").trim();
  const out = { ...values };
  for (const f of fields) {
    if (f.type !== "select" || !out[f.key]) continue;
    const option = f.options?.find((o) => plain(o) === plain(out[f.key]!));
    if (option) out[f.key] = option;
  }
  return out;
}
