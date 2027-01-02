"use client";

import { PageHeaderCard } from "@/components/layout/PageHeaderCard";
/**
 * New/Edit Insurance Policy form.
 *
 *  0. Upload policy document → AI auto-fill (advisory; RM reviews before save).
 *  1. Pick the client (InvestorLookup).
 *  2. Plan details — insurer, plan name, type, sum assured, premium.
 *  3. Schedule — start, term, next premium due.
 *  4. Type-specific details (motor / health / general).
 *  5. Nominee.
 *  6. Status + remarks.
 *
 * The form is TYPE-AWARE: the fields shown adapt to the selected policy type's
 * category (life / health / motor / general), like the Sanchay tracker.
 *
 * It is a Life Insurance form or a General Insurance form, by that type
 * (lib/insurance/segment.ts): the type list holds one side only, and the switch
 * at the top moves between them. ?segment= opens it on a side.
 */

import { useMemo, useState, useEffect, useRef, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ChevronLeft,
  Shield,
  Loader2,
  Save,
  IndianRupee,
  UploadCloud,
  Sparkles,
  AlertTriangle,
  Lock,
  Plus,
  Trash2,
} from "lucide-react";
import { InvestorLookup } from "@/components/common/InvestorLookup";
import { PolicyFamilyPanel } from "@/components/insurance/PolicyFamilyPanel";
import { ageFromDob } from "@/lib/insurance/family-panel";
import {
  followTerm, NO_TERM_DATES, PREMIUM_YEARS_FLAG, PREMIUM_YEARS_LABEL, termDates, usesLifeDue, usesPremiumYears, type TermDates,
} from "@/lib/insurance/premium-years";
import { useFirmFlag } from "@/components/common/FirmFlags";
import { AssociateField } from "@/components/insurance/commission/AssociateField";
import { COMMISSION_FLOW_FLAG } from "@/lib/insurance/commission/core";
import { careFieldsFor, POLICY_CARE_FLAG, productOf, productsOf, renewalDraft, saysNo, typeOfProduct, variantFills, variantsFor } from "@/lib/insurance/policy-care/core";
import { usePolicyOwners } from "@/components/insurance/policy-care/OwnerSelect";
import { usePolicyCopy, useRenewable } from "@/components/insurance/policy-care/form-hooks";
import { notify } from "@/components/ui/Toast";
import { PROPOSER_FROM_CLIENT_FLAG, fillProposer, proposerAfterDocument, proposerOf, type FilledProposer } from "@/lib/insurance/proposer-from-client";
import {
  asksPolicyBasis, floaterValue, memberSumTotal, POLICY_BASIS_FLAG, POLICY_BASIS_LABEL, policyBasis,
} from "@/lib/insurance/policy-basis";
import {
  fillRelations, keepLinks, memberName, MEMBERS_FROM_CLIENTS_FLAG, placeMember, rowsToLink, unlinkedNames, usesClientLifeAssured, usesClientMembers,
} from "@/lib/insurance/insured-members";
import { MemberDetailCards } from "@/components/insurance/MemberDetailCards";
import { MemberPickerDialog } from "@/components/insurance/MemberPickerDialog";
import { AgencyPicker } from "@/components/insurance/AgencyPicker";
import { InsurerField } from "@/components/product-companies/InsurerField";
import { matchCompany } from "@/lib/product-companies/entry";
import {
  DEFAULT_TYPE, parseSegment, registerHref, SEGMENT_LABEL, SEGMENTS, segmentOfType, withSegment, type Segment,
} from "@/lib/insurance/segment";
import type { FamilyMemberLite } from "@/lib/families/lookup";
import { SelectField } from "@/components/ui/SelectField";
import {
  INSURANCE_EXTRA_FIELDS_FLAG,
  MEMBER_PREMIUM_COLUMN,
  PAYMENT_BLOCK,
  extraBlockFor,
  type ExtraBlock,
} from "@/lib/insurance/extra-fields";
import { DatePicker } from "@/components/ui/DatePicker";
import { ExtractionTimeline } from "@/components/insurance/ExtractionTimeline";
import { AiDocumentConsentDialog } from "@/components/ai/AiDocumentConsentDialog";
import {
  removeMemberCovers, renameMemberCovers, splitCoverLines, splitOptionalCovers,
} from "@/lib/insurance/member-covers";
import { coverRowMember } from "@/lib/insurance/optional-covers";
import { OptionalCoversMatrix } from "@/components/insurance/OptionalCoversMatrix";
import { formatINR } from "@/lib/utils";
import { annualFrom, eachPeriod, installmentOf, premiumFieldLabel } from "@/lib/insurance/premium";
import type { InsuranceExtraction, InsuranceCategory } from "@/lib/ai/assistant";
import { PhoneField } from "@/components/ui/PhoneField";

const POLICY_TYPES: [string, string][] = [
  ["term", "Term Life"],
  ["ulip", "ULIP"],
  ["endowment", "Endowment"],
  ["money_back", "Money-back"],
  ["health", "Health"],
  ["critical_illness", "Critical Illness"],
  ["personal_accident", "Personal Accident"],
  ["motor", "Motor"],
  ["travel", "Travel"],
  ["home", "Home"],
  ["life_other", "Life — Other"],
  ["fire", "Fire / Property"],
  ["marine", "Marine"],
  ["burglary", "Burglary"],
  ["workmen_comp", "Workmen Comp (WC)"],
  ["group_personal_accident", "Group Personal Accident (GPA)"],
  ["group_health", "Group Health (GHI)"],
  ["general_other", "General — Other"],
];

const CATEGORY_BY_TYPE: Record<string, InsuranceCategory> = {
  term: "life",
  ulip: "life",
  endowment: "life",
  money_back: "life",
  life_other: "life",
  health: "health",
  critical_illness: "health",
  personal_accident: "general",
  motor: "motor",
  travel: "general",
  home: "general",
  fire: "general",
  marine: "general",
  burglary: "general",
  workmen_comp: "general",
  group_personal_accident: "general",
  group_health: "health",
  general_other: "general",
};

/**
 * Which sections the form shows, by policy type. The four categories above
 * drive storage and the AI auto-fill; this finer "kind" only decides what the
 * form ASKS, after what each kind of Indian policy schedule actually carries:
 * a motor schedule has a vehicle, IDV, NCB, add-ons and OD/TP premium — no
 * insured members, optional-cover matrix or 80-D; a life policy has one life
 * assured and riders; travel has a trip and travellers; a home / fire policy
 * has a property. Details already saved under a hidden section are kept.
 */
type FormKind = "life" | "health" | "motor" | "travel" | "property" | "accident" | "general";
const KIND_BY_TYPE: Record<string, FormKind> = {
  term: "life", ulip: "life", endowment: "life", money_back: "life", life_other: "life",
  health: "health", critical_illness: "health", group_health: "health",
  motor: "motor",
  travel: "travel",
  home: "property", fire: "property", burglary: "property",
  personal_accident: "accident", group_personal_accident: "accident",
  marine: "general", workmen_comp: "general", general_other: "general",
};

const MOTOR_ADD_ONS: [string, string][] = [
  ["zero_dep", "Zero depreciation"],
  ["engine_protect", "Engine protection"],
  ["rsa", "Roadside assistance"],
  ["ncb_protect", "NCB protection"],
  ["consumables", "Consumables"],
  ["return_to_invoice", "Return to invoice"],
  ["key_replacement", "Key replacement"],
  ["tyre_protect", "Tyre protection"],
];


/** What is paid each time, from the stored annual premium, as the form's text value. */
const perInstallment = (annual: number, freq: string) => String(installmentOf(annual, freq));

/** Friendly labels for the low-confidence + filled-field summaries. */
const FIELD_LABELS: Record<string, string> = {
  insurer: "Insurer",
  planName: "Plan name",
  policyNumber: "Policy number",
  policyType: "Policy type",
  sumAssured: "Sum assured",
  annualPremium: "Premium",
  premiumFrequency: "Frequency",
  policyStartDate: "Start date",
  maturityDate: "Expiry date",
  nextPremiumDueDate: "Next due",
  nomineeName: "Nominee",
};

export default function NewInsurancePage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center min-h-[400px]">
          <Loader2 className="size-8 animate-spin text-brand-cyan" />
        </div>
      }
    >
      <NewInsuranceForm />
    </Suspense>
  );
}

function NewInsuranceForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const editId = searchParams.get("edit");
  const opened = parseSegment(searchParams.get("segment"));
  // The firm's policy care (lib/insurance/policy-care): product names, the owner, what the policy renews, and its papers.
  const careFirm = useFirmFlag(POLICY_CARE_FLAG);
  const renewParam = careFirm && !editId ? searchParams.get("renew") : null;
  const owners = usePolicyOwners(careFirm);
  /** The owner as it was loaded, and the one chosen here. */
  const [savedOwner, setSavedOwner] = useState<{ id: string; name: string } | null>(null);
  const [chosenOwner, setOwnerId] = useState("");
  // The renewed policy's owner may not sell here any more; then it is whoever enters this one.
  const ownerId = owners.some((o) => o.id === chosenOwner) || (editId && savedOwner?.id === chosenOwner) ? chosenOwner : "";
  const [renewsId, setRenewsId] = useState("");
  // A saved policy that already says what it renews keeps that.
  const [linked, setLinked] = useState(false);
  const policyCopy = usePolicyCopy(careFirm);

  const [investor, setInvestor] = useState<{ id: string; name: string } | null>(null);
  /** The picked client's own details, for the life assured / insured "Self" row. */
  const [clientInfo, setClientInfo] = useState<{ id: string; name: string; dob: string; gender: string } | null>(null);
  const selfAdded = useRef<Set<string>>(new Set());
  const [form, setForm] = useState({
    policyNumber: "",
    insurer: "",
    planName: "",
    policyType: DEFAULT_TYPE[opened ?? "life"],
    livesCovered: 1,
    sumAssured: "",
    premiumAmount: "", // what is paid each time, at the chosen frequency (the annual figure is worked out)
    commission: "",
    premiumFrequency: "annual",
    premiumPayingTermYears: "",
    policyTermYears: "",
    policyStartDate: new Date().toISOString().slice(0, 10),
    maturityDate: "",
    nextPremiumDueDate: "",
    nomineeName: "",
    nomineeRelation: "",
    nomineeShare: 100,
    status: "active",
    remarks: "",
  });
  /** Category-specific extras + businessType + proposer (lands in details JSONB). */
  const [details, setDetails] = useState<Record<string, any>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  /** The firm's insuranceExtraFields flag: the per-line fields Zoho kept (lib/insurance/extra-fields.ts). */
  const [extraFields, setExtraFields] = useState(false);
  // "Commission: see" (rbac.ts): without it the field is not asked.
  const [askCommission, setAskCommission] = useState(false);
  useEffect(() => {
    (async () => {
      try {
        const r = await fetch("/api/me");
        if (!r.ok) return;
        const j = await r.json();
        setExtraFields(j?.license?.featureFlags?.[INSURANCE_EXTRA_FIELDS_FLAG] === true);
        setAskCommission((j?.capabilities ?? []).includes("insurance.commission.view"));
      } catch {
        /* the flag is optional — the ordinary form still works */
      }
    })();
  }, []);

  // ── AI auto-fill state ──────────────────────────────────────────────────
  const fileRef = useRef<HTMLInputElement>(null);
  const [extracting, setExtracting] = useState(false);
  // The AI reader sends the document as uploaded, so it is asked for first
  // (NDA clause 4.7): null = not known yet, then whatever GET /api/insurance/extract says.
  const [aiReader, setAiReader] = useState<boolean | null>(null);
  const [consentFor, setConsentFor] = useState<File | null>(null);
  useEffect(() => {
    fetch("/api/insurance/extract", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setAiReader(j?.ai === true))
      .catch(() => setAiReader(false));
  }, []);
  const [progress, setProgress] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [extractMsg, setExtractMsg] = useState<{
    filled: number;
    warnings: string[];
    lowConf: string[];
  } | null>(null);

  const side = segmentOfType(form.policyType);
  const sideRef = useRef<Segment>(side);
  sideRef.current = side;
  // A firm that reads the term as "No of Years Premium Paid" on General policies.
  const premiumYearsFirm = useFirmFlag(PREMIUM_YEARS_FLAG);
  // The associate or agency the policy came through: their payout is made from the agreed rates.
  const commissionFlow = useFirmFlag(COMMISSION_FLOW_FLAG);
  const premiumYears = usesPremiumYears(premiumYearsFirm, form.policyType);
  // Same firm, Life policy: next premium due = start + premium paying term − 1 day.
  const lifeDue = usesLifeDue(premiumYearsFirm, form.policyType);
  const dueYears = lifeDue ? form.premiumPayingTermYears : undefined;
  /** The dates last filled from start + years; a date still equal to one follows. */
  const autoDates = useRef<TermDates>(NO_TERM_DATES);
  /** A saved policy's start and years, under that rule: opening it changes no date. */
  const savedBasis = useRef<string | null>(null);
  /** Someone (the link, the saved policy, the person or a document) has chosen
   *  the side; a document of the other side then asks before switching. */
  const sideChosen = useRef(Boolean(opened || editId || renewParam));
  /** The type an uploaded document read as, when it belongs to the other side. */
  const [otherSideType, setOtherSideType] = useState<string | null>(null);
  function pickType(policyType: string) {
    sideChosen.current = true;
    setOtherSideType(null);
    set("policyType", policyType);
  }
  const category: InsuranceCategory = CATEGORY_BY_TYPE[form.policyType] ?? "general";
  const isLife = category === "life";
  const careProduct = productOf(form.policyType, details.product);
  const isHealth = category === "health";
  const isMotor = category === "motor";
  const showMaturity = isLife;
  const showPPT = isLife;
  const kind: FormKind = KIND_BY_TYPE[form.policyType] ?? "general";
  // Nominees exist on life, health, accident and travel policies — not on a
  // vehicle or a building.
  const showNominee = kind === "life" || kind === "health" || kind === "accident" || kind === "travel";
  const hasPeople = kind === "health" || kind === "life" || kind === "travel" || kind === "accident";
  /** Section number of the cover-specific block: after 1 Policyholder · 2 Plan · 3 Schedule · 4 Holder details (· 5 People). */
  const nType = hasPeople ? 6 : 5;
  const sumLabel = isMotor ? "IDV (₹)" : isLife ? "Sum assured (₹)" : "Sum insured (₹)";
  // A firm that says on a health policy whether it is Individual or Floater:
  // Individual asks the sum insured per member (lib/insurance/policy-basis.ts).
  const basisFirm = useFirmFlag(POLICY_BASIS_FLAG);
  const asksBasis = asksPolicyBasis(basisFirm, form.policyType);
  const basis = asksBasis ? policyBasis(details) : "";
  const perMemberSum = basis === "individual";
  const membersTotal = perMemberSum ? memberSumTotal(details.insuredMembers) : null;
  // A firm whose insured members come from the Client list (lib/insurance/insured-members.ts).
  const membersFirm = useFirmFlag(MEMBERS_FROM_CLIENTS_FLAG);
  const clientMembers = usesClientMembers(membersFirm, form.policyType);
  // Life assured from the Client list too (same switch); the health cards stay health-only.
  const lifeFromClients = usesClientLifeAssured(membersFirm, KIND_BY_TYPE[form.policyType] ?? "general");
  const pickFromClients = clientMembers || lifeFromClients;
  /** The member row being chosen; index null = a new member. */
  const [picking, setPicking] = useState<{ index: number | null } | null>(null);
  /** Names a saved policy held before it was linked to clients. */
  const savedUnlinked = useRef<Set<string>>(new Set());

  const toYmd = (d: any) => (d ? String(d).substring(0, 10) : "");

  useEffect(() => {
    if (!editId) return;
    let active = true;
    async function load() {
      setBusy(true);
      setErr(null);
      try {
        const res = await fetch(`/api/insurance/${editId}`);
        if (!res.ok) throw new Error(`Failed to load policy (${res.status})`);
        const data = await res.json();
        if (!active) return;
        setInvestor({ id: data.investorId, name: data.investorName || "Unknown Client" });
        if (usesLifeDue(premiumYearsFirm, data.policyType || "term")) {
          // A saved Life policy keeps its dates until start, term or premium paying term changes.
          const start = toYmd(data.policyStartDate);
          const years = data.policyTermYears != null ? String(data.policyTermYears) : "";
          const ppt = data.premiumPayingTermYears != null ? String(data.premiumPayingTermYears) : "";
          savedBasis.current = `${start}|${years}|${ppt}`;
          autoDates.current = termDates(start, years, false, ppt);
        }
        if (usesPremiumYears(premiumYearsFirm, data.policyType || "term")) {
          const start = toYmd(data.policyStartDate);
          const years = data.policyTermYears != null ? String(data.policyTermYears) : "";
          savedBasis.current = `${start}|${years}|`;
          // An expiry saved under the ordinary rule was filled automatically too:
          // it follows once start or years are changed.
          const ordinary = termDates(start, years, false).maturityDate;
          const filled = termDates(start, years, true);
          autoDates.current = toYmd(data.maturityDate) === ordinary ? { ...filled, maturityDate: ordinary } : filled;
        }
        setForm({
          policyNumber: data.policyNumber || "",
          insurer: data.insurer || "",
          planName: data.planName || "",
          policyType: data.policyType || "term",
          livesCovered: data.livesCovered || 1,
          sumAssured: data.sumAssured != null ? String(data.sumAssured) : "",
          premiumAmount: data.annualPremium != null ? perInstallment(Number(data.annualPremium), data.premiumFrequency || "annual") : "",
          commission: data.commissionPaisa != null ? String(data.commissionPaisa) : "",
          premiumFrequency: data.premiumFrequency || "annual",
          premiumPayingTermYears:
            data.premiumPayingTermYears != null ? String(data.premiumPayingTermYears) : "",
          policyTermYears: data.policyTermYears != null ? String(data.policyTermYears) : "",
          policyStartDate: toYmd(data.policyStartDate),
          maturityDate: toYmd(data.maturityDate),
          nextPremiumDueDate: toYmd(data.nextPremiumDueDate),
          nomineeName: data.nomineeName || "",
          nomineeRelation: data.nomineeRelation || "",
          nomineeShare: data.nomineeShare != null ? data.nomineeShare : 100,
          status: data.status || "active",
          remarks: data.remarks || "",
        });
        setLinked(!!data.renewedFromId);
        setSavedOwner(data.soldByUserId ? { id: data.soldByUserId, name: data.ownerName || "Current owner" } : null);
        setOwnerId(data.soldByUserId || "");
        savedUnlinked.current = unlinkedNames(data.details?.insuredMembers);
        setDetails(data.details && typeof data.details === "object" ? data.details : {});
      } catch (e: any) {
        if (active) setErr(e.message || "An error occurred loading the policy.");
      } finally {
        if (active) setBusy(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [editId]);

  // "Record new policy": the policy being renewed, with this year's figures left to enter.
  useEffect(() => {
    if (!renewParam) return;
    let live = true;
    (async () => {
      try {
        const res = await fetch(`/api/insurance/${renewParam}`);
        const old = await res.json().catch(() => ({}));
        if (!live) return;
        if (!res.ok) { setErr("The policy to renew could not be opened."); return; }
        const draft = renewalDraft({ ...old, maturityDate: toYmd(old.maturityDate) || null, nextPremiumDueDate: toYmd(old.nextPremiumDueDate) || null });
        savedUnlinked.current = unlinkedNames(draft.details.insuredMembers as Record<string, unknown>[]);
        selfAdded.current.add(old.investorId);
        setInvestor({ id: old.investorId, name: old.investorName || "Client" });
        setRenewsId(renewParam);
        setOwnerId(old.soldByUserId || "");
        setDetails((s) => ({ ...s, ...draft.details }));
        setForm((f) => ({
          ...f, insurer: old.insurer || "", planName: old.planName || "", policyType: old.policyType || f.policyType, livesCovered: old.livesCovered || 1,
          // A vehicle's IDV is new every year.
          sumAssured: old.sumAssured != null && old.policyType !== "motor" ? String(old.sumAssured) : "", premiumFrequency: old.premiumFrequency || "annual",
          premiumPayingTermYears: old.premiumPayingTermYears != null ? String(old.premiumPayingTermYears) : "",
          policyTermYears: old.policyTermYears != null ? String(old.policyTermYears) : "1", policyStartDate: draft.start ?? f.policyStartDate, maturityDate: "",
          nomineeName: old.nomineeName || "", nomineeRelation: old.nomineeRelation || "", nomineeShare: old.nomineeShare ?? 100,
        }));
      } catch {
        if (live) setErr("The policy to renew could not be opened.");
      }
    })();
    return () => { live = false; };
  }, [renewParam]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The policies of this client that a new one can renew. */
  const renewable = useRenewable(careFirm && !linked ? investor?.id ?? null : null, editId);

  function set<K extends keyof typeof form>(k: K, v: (typeof form)[K]) {
    setForm((s) => ({ ...s, [k]: v }));
  }
  function setD(k: string, v: any) {
    setDetails((s) => ({ ...s, [k]: v }));
  }
  const d = (k: string) => (details[k] != null ? String(details[k]) : "");
  const proposerAddress = d("addressLine1") || d("city")
    ? [d("addressLine1"), d("city"), d("state"), d("postalCode")].filter(Boolean).join(", ")
    : "";
  /** Rows of a table stored under details[key] (always an array). */
  const rowsOf = (k: string): Record<string, any>[] =>
    Array.isArray(details[k]) ? (details[k] as Record<string, any>[]) : [];

  // ── Family mapping: a household member becomes the life assured / a nominee ──
  const hasName = (r: Record<string, any> | undefined) => String(r?.name ?? "").trim() !== "";
  function addInsuredFromFamily(m: FamilyMemberLite, relation: string) {
    const row = { investorId: m.id, name: m.name, gender: m.gender ?? "", dob: m.dob ?? "", age: ageFromDob(m.dob), relation };
    setDetails((s) => {
      const cur = (Array.isArray(s.insuredMembers) ? s.insuredMembers : []).filter(hasName);
      return { ...s, insuredMembers: [...cur, row] };
    });
  }
  // The Relation box: each chosen client's relation to the policyholder, from the
  // family mapping and the client master. Looked up again when either changes.
  const filledRelations = useRef<Record<string, string>>({});
  const holderId = investor?.id ?? "";
  const memberIds = pickFromClients
    ? rowsOf("insuredMembers").flatMap((r) => (r?.investorId ? [String(r.investorId)] : [])).join(",")
    : "";
  useEffect(() => {
    if (!holderId || !memberIds) return;
    let live = true;
    fetch(`/api/insurance/member-relations?holderId=${holderId}&memberIds=${memberIds}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!live || !j?.relations) return;
        const before = filledRelations.current;
        filledRelations.current = j.relations;
        setDetails((s) => {
          if (!Array.isArray(s.insuredMembers)) return s;
          const rows = fillRelations(s.insuredMembers, j.relations, holderId, before);
          return rows === s.insuredMembers ? s : { ...s, insuredMembers: rows };
        });
      })
      .catch(() => { /* the box stays as it is — it can be typed */ });
    return () => { live = false; };
  }, [holderId, memberIds]);
  function addNomineeFromFamily(m: FamilyMemberLite, relation: string) {
    setDetails((s) => {
      const cur = (Array.isArray(s.nominees) ? s.nominees : []).filter(hasName);
      return { ...s, nominees: [...cur, { name: m.name, relation, share: cur.length ? "" : "100", dob: m.dob ?? "", email: "" }] };
    });
  }
  // A policy usually covers its holder: the first life-assured / insured row is the
  // client themselves (name, gender, date of birth, age), once, and only into an empty table.
  useEffect(() => {
    if (!clientInfo || !hasPeople || selfAdded.current.has(clientInfo.id)) return;
    selfAdded.current.add(clientInfo.id);
    setDetails((s) => {
      const cur = Array.isArray(s.insuredMembers) ? s.insuredMembers : [];
      if (cur.some(hasName) || !clientInfo.name) return s;
      return { ...s, insuredMembers: [{ investorId: clientInfo.id, name: clientInfo.name, gender: clientInfo.gender, dob: clientInfo.dob, age: ageFromDob(clientInfo.dob), relation: "Self" }] };
    });
  }, [clientInfo, hasPeople]); // eslint-disable-line react-hooks/exhaustive-deps

  // Gross premium is the total of the premium rows and keeps up as rows are
  // added, edited or removed — until someone types a different figure, which
  // is then left alone.
  function setPremiumRows(rows: Record<string, any>[]) {
    setDetails((s) => {
      const gross = s.grossPremium == null ? "" : String(s.grossPremium).trim();
      const before = premiumRowsTotal(s.premiumBreakdown);
      const follows = gross === "" || (before != null && Number(gross) === before);
      const after = premiumRowsTotal(rows);
      return {
        ...s,
        premiumBreakdown: rows,
        ...(follows ? { grossPremium: after == null ? "" : String(after) } : {}),
      };
    });
  }

  // Fill the policyholder's contact, address and nominees from the client
  // record when a client is picked. Only empty fields — or fields still holding
  // what the previous pick filled — are written, so nothing typed or read off
  // the policy document is overwritten.
  const prefilled = useRef<Record<string, string>>({});
  /** Fills the proposer from the client too (lib/insurance/proposer-from-client.ts). */
  const proposerFirm = useFirmFlag(PROPOSER_FROM_CLIENT_FLAG);
  const filledProposer = useRef<FilledProposer>({});
  /** The nominee rows the form last filled by itself; a policy document may replace them. */
  const seededNominees = useRef("");
  async function fillFromClient(id: string) {
    try {
      const res = await fetch(`/api/investors/${id}`, { cache: "no-store" });
      if (!res.ok) return;
      const inv = (await res.json())?.investor;
      if (!inv) return;
      setClientInfo({
        id, name: String(inv.name ?? ""), dob: inv.dob ? String(inv.dob).slice(0, 10) : "",
        gender: inv.gender === "M" ? "Male" : inv.gender === "F" ? "Female" : inv.gender === "O" ? "Other" : "",
      });
      const addr = (inv.address ?? {}) as Record<string, string | undefined>;
      const vals: Record<string, string> = {
        email: inv.email ?? "",
        mobile: inv.phone ?? inv.whatsappPhone ?? "",
        addressLine1: addr.line1 ?? "",
        city: addr.city ?? "",
        state: addr.state ?? "",
        postalCode: addr.pincode ?? "",
        country: addr.country || "India",
        gstin: inv.typeDetails?.gstin ?? "",
      };
      let guardian = null;
      if (proposerFirm && inv.investorCategory === "minor" && inv.guardianInvestorId) {
        const g = await fetch(`/api/investors/${inv.guardianInvestorId}`, { cache: "no-store" });
        if (g.ok) guardian = (await g.json())?.investor ?? null;
      }
      const clientNominees = Array.isArray(inv.nominees) && inv.nominees.length
        ? inv.nominees
        : inv.nomineeName
          ? [{ name: inv.nomineeName, relation: inv.nomineeRelation ?? "", sharePct: 100, dob: inv.nomineeDob ?? "" }]
          : [];
      // Read outside the updater: React may run that twice.
      const last = prefilled.current;
      const lastProposer = filledProposer.current;
      setDetails((s) => {
        const next = { ...s };
        const filled: Record<string, string> = {};
        for (const [k, v] of Object.entries(vals)) {
          const cur = s[k] == null ? "" : String(s[k]);
          const mine = last[k];
          const free = cur === "" || (mine !== undefined && cur === mine) || (k === "country" && cur === "India");
          if (free && v) { next[k] = v; filled[k] = v; }
          // The last client's own detail never stays under this client's name.
          else if (proposerFirm && cur && cur === mine) next[k] = "";
        }
        if (!(Array.isArray(s.nominees) && s.nominees.some((r: any) => String(r?.name ?? "").trim())) && clientNominees.length) {
          next.nominees = clientNominees.map((n: any) => ({
            name: n.name ?? "",
            relation: n.relation ?? "",
            share: n.sharePct != null ? String(n.sharePct) : "",
            dob: n.dob ? String(n.dob).slice(0, 10) : "",
            email: "",
          }));
          seededNominees.current = JSON.stringify(next.nominees);
        }
        prefilled.current = filled;
        if (!proposerFirm) return next;
        const proposer = fillProposer(next, proposerOf(inv, guardian), lastProposer);
        filledProposer.current = proposer.filled;
        return proposer.details;
      });
    } catch {
      /* the fields simply stay as they are — the user can type them */
    }
  }

  // Country defaults to India unless the document / user says otherwise.
  useEffect(() => {
    setDetails((s) => (s.country ? s : { ...s, country: "India" }));
  }, []);

  // "Proposer address same as policyholder" — mirror the policyholder address
  // into the proposer address fields whenever the toggle is on or the source
  // address changes, so the proposer block stays in sync without re-typing.
  useEffect(() => {
    if (!details.proposerSameAddress) return;
    setDetails((s) => ({
      ...s,
      proposerAddressLine1: s.addressLine1 ?? "",
      proposerCity: s.city ?? "",
      proposerState: s.state ?? "",
      proposerPostalCode: s.postalCode ?? "",
      proposerCountry: s.country ?? "India",
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [details.proposerSameAddress, details.addressLine1, details.city, details.state, details.postalCode, details.country]);

  /** A document's wording of an insurer becomes the Company master's, when one
   *  listed company plainly is it. */
  async function pickListedInsurer(read: string, readSide: Segment) {
    const companies = await fetch("/api/product-companies")
      .then(async (r) => (r.ok ? (await r.json()).companies : []))
      .catch(() => []);
    const listed = matchCompany(read, companies, readSide);
    if (listed) setForm((s) => (s.insurer === read ? { ...s, insurer: listed } : s));
  }

  /** Map an AI extraction onto the form — only overwrites fields the model
   *  actually found, so a partial scan never blanks what the RM already typed. */
  function applyDraft(x: InsuranceExtraction) {
    // A document of the other side never moves the form on its own.
    const other = x.policyType && sideChosen.current && segmentOfType(x.policyType) !== sideRef.current ? x.policyType : null;
    setOtherSideType(other);
    if (x.policyType) sideChosen.current = true;
    setForm((s) => ({
      ...s,
      policyNumber: x.policyNumber ?? s.policyNumber,
      insurer: x.insurer ?? s.insurer,
      planName: x.planName ?? s.planName,
      policyType: other ? s.policyType : x.policyType ?? s.policyType,
      livesCovered: x.livesCovered ?? s.livesCovered,
      sumAssured: x.sumAssured != null ? String(x.sumAssured) : s.sumAssured,
      // The form holds what is paid each time. The reader returns the figure as
      // PRINTED for one payment; only when it found a year's figure alone is that
      // divided by the payments a year.
      premiumAmount:
        x.installmentPremium != null
          ? String(x.installmentPremium)
          : x.annualPremium != null
            ? perInstallment(Number(x.annualPremium), x.premiumFrequency ?? s.premiumFrequency)
            : s.premiumAmount,
      premiumFrequency: x.premiumFrequency ?? s.premiumFrequency,
      premiumPayingTermYears:
        x.premiumPayingTermYears != null ? String(x.premiumPayingTermYears) : s.premiumPayingTermYears,
      policyTermYears: x.policyTermYears != null ? String(x.policyTermYears) : s.policyTermYears,
      policyStartDate: x.policyStartDate ?? s.policyStartDate,
      maturityDate: x.maturityDate ?? s.maturityDate,
      nextPremiumDueDate: x.nextPremiumDueDate ?? s.nextPremiumDueDate,
      nomineeName: x.nomineeName ?? s.nomineeName,
      nomineeRelation: x.nomineeRelation ?? s.nomineeRelation,
    }));
    const { nominees: readRows, ...read } = (x.details && typeof x.details === "object" ? x.details : {}) as {
      nominees?: Record<string, any>[];
      insuredMembers?: Record<string, unknown>[];
      [k: string]: unknown;
    };
    const nominees = readRows?.length
      ? readRows
      : x.nomineeName
        ? [{ name: x.nomineeName, relation: x.nomineeRelation ?? "", share: "100", dob: "", email: "" }]
        : null;
    setDetails((prev) => {
      // The policy's own nominees replace rows the form filled by itself (the
      // client record, an earlier upload) — never rows someone typed. The first
      // row is what gets saved, so keeping them ignored the document.
      const current = Array.isArray(prev.nominees) ? prev.nominees : [];
      const replace = nominees && (!current.some(hasName) || JSON.stringify(current) === seededNominees.current);
      if (nominees && replace) seededNominees.current = JSON.stringify(nominees);
      const merged = {
        ...prev,
        ...read,
        ...(Array.isArray(read.insuredMembers) ? { insuredMembers: keepLinks(prev.insuredMembers, read.insuredMembers) } : {}),
        ...(x.businessType ? { businessType: x.businessType } : {}),
        ...(x.proposerName ? { proposerName: x.proposerName } : {}),
        ...(x.proposerPan ? { proposerPan: x.proposerPan } : {}),
        ...(replace ? { nominees } : {}),
      };
      return proposerFirm ? proposerAfterDocument(merged, { ...read, proposerName: x.proposerName }, filledProposer.current) : merged;
    });
  }

  function onFile(file: File) {
    setErr(null);
    setExtractMsg(null);
    const okType = ["application/pdf", "image/jpeg", "image/jpg", "image/png"].includes(file.type);
    if (!okType) {
      setErr("Upload a PDF, JPG, or PNG.");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setErr("File too large — maximum is 25MB.");
      return;
    }
    // Kept even when it cannot be read: the form is then filled by hand.
    policyCopy.keep(file);
    // Ask before the AI reader gets the document. When it is not known yet the
    // upload goes without the confirmation and the server answers 428 if needed.
    if (aiReader) {
      setConsentFor(file);
      return;
    }
    void extractFile(file, false);
  }

  async function extractFile(file: File, aiConfirmed: boolean) {
    setExtracting(true);
    setProgress(5);
    // Staged progress — the extract is one opaque request, so ease toward 90%
    // while it runs and snap to 100% on response. Stage label derives from %.
    const timer = setInterval(() => {
      setProgress((p) => (p >= 90 ? 90 : p + Math.max(1, Math.round((93 - p) * 0.06))));
    }, 350);
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (aiConfirmed) fd.append("aiConfirmed", "1");
      const res = await fetch("/api/insurance/extract", { method: "POST", body: fd });
      const j = await res.json();
      if (res.status === 428 && j?.needsConfirm) {
        setAiReader(true);
        setConsentFor(file);
        return;
      }
      if (!res.ok) {
        setErr(j.error ?? `Extraction failed (${res.status}).`);
        return;
      }
      const x = j.draft as InsuranceExtraction;
      applyDraft(x);
      if (x.insurer) void pickListedInsurer(x.insurer, x.policyType ? segmentOfType(x.policyType) : sideRef.current);
      const topFields: Record<string, unknown> = {
        insurer: x.insurer,
        planName: x.planName,
        policyNumber: x.policyNumber,
        policyType: x.policyType,
        sumAssured: x.sumAssured,
        annualPremium: x.installmentPremium ?? x.annualPremium,
        premiumFrequency: x.premiumFrequency,
        policyStartDate: x.policyStartDate,
        maturityDate: x.maturityDate,
        nextPremiumDueDate: x.nextPremiumDueDate,
        nomineeName: x.nomineeName,
      };
      const filled = Object.values(topFields).filter((v) => v != null && v !== "").length;
      const lowConf = Object.entries(x.fieldConfidence || {})
        .filter(([, v]) => typeof v === "number" && v < 0.6)
        .map(([k]) => (k === "maturityDate" && sideRef.current === "life" ? "Maturity date" : FIELD_LABELS[k] ?? k));
      // A new policy's start date opens as today — say so when the document gave none.
      const warnings = [
        ...(x.warnings || []),
        ...(!x.policyStartDate && !editId && filled > 0 ? ["The policy start date was not found on the document — set it (the box still shows the earlier date)."] : []),
      ];
      setExtractMsg({ filled, warnings, lowConf });
      if (filled === 0 && (x.warnings?.length ?? 0) === 0) {
        setErr("Couldn't read policy fields from that file — try a clearer scan or enter manually.");
      }
    } catch (e: any) {
      setErr(e.message || "Extraction failed.");
    } finally {
      clearInterval(timer);
      setProgress(100);
      setTimeout(() => { setExtracting(false); setProgress(0); }, 400);
    }
  }

  // What the person typed is the premium for ONE payment at the chosen
  // frequency (the policy document's figure); the annual premium every
  // dashboard uses is that times the payments a year. They read the annual
  // figure back below, so a quarterly 10,000 is never mistaken for 2,500.
  const annualPremium = useMemo(() => {
    const amt = parseFloat(form.premiumAmount) || 0;
    return amt ? annualFrom(amt, form.premiumFrequency) : null;
  }, [form.premiumAmount, form.premiumFrequency]);

  // The expiry — and, under "No of Years Premium Paid", the next premium due —
  // follows start + term until the person types a date of their own: a typed or
  // read-off date is never overwritten (lib/insurance/premium-years.ts).
  useEffect(() => {
    if (savedBasis.current !== null) {
      if ((premiumYears || lifeDue) && savedBasis.current === `${form.policyStartDate}|${form.policyTermYears}|${lifeDue ? form.premiumPayingTermYears : ""}`) return;
      savedBasis.current = null;
    }
    const { dates, auto } = followTerm(
      { maturityDate: form.maturityDate, nextPremiumDueDate: form.nextPremiumDueDate },
      autoDates.current,
      { startISO: form.policyStartDate, years: form.policyTermYears, premiumYears, dueYears },
    );
    autoDates.current = auto;
    if (dates.maturityDate !== form.maturityDate || dates.nextPremiumDueDate !== form.nextPremiumDueDate) {
      setForm((f) => ({ ...f, ...dates }));
    }
  }, [form.policyStartDate, form.policyTermYears, form.premiumPayingTermYears, premiumYears, lifeDue]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The "Auto from …" links: put the worked-out date back over a typed one. */
  function autoFill(field: keyof TermDates) {
    const next = termDates(form.policyStartDate, form.policyTermYears, premiumYears, dueYears)[field];
    if (!next) return;
    autoDates.current = { ...autoDates.current, [field]: next };
    set(field, next);
  }

  async function save() {
    if (!investor) {
      setErr("Pick a client first.");
      return;
    }
    if (!form.insurer.trim() || !form.planName.trim()) {
      setErr("Insurer and plan name are required.");
      return;
    }
    // Members only go on a policy from the Client list.
    const unchosen = pickFromClients ? rowsToLink(rowsOf("insuredMembers"), savedUnlinked.current) : [];
    if (unchosen.length) {
      setErr(`Choose ${memberName(rowsOf("insuredMembers")[unchosen[0]])} from the Client list (or add them) before saving.`);
      setPicking({ index: unchosen[0] });
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      // Drop empty detail keys so we don't persist a blob of "".
      const cleanDetails: Record<string, any> = {};
      for (const [k, v] of Object.entries(details)) {
        if (v !== "" && v != null) cleanDetails[k] = v;
      }
      // The policyholder is the client picked in section 1 — one name, not two.
      cleanDetails.holderName = investor.name;
      // Life assured: the age saved is the one the date of birth gives today.
      if (lifeFromClients && Array.isArray(cleanDetails.insuredMembers)) {
        cleanDetails.insuredMembers = (cleanDetails.insuredMembers as Record<string, any>[]).map((r) => {
          const age = ageFromDob(String(r?.dob ?? ""));
          return age ? { ...r, age } : r;
        });
      }
      if (careFirm) {
        cleanDetails.product = productOf(form.policyType, details.product);
        // Imported motor policies hold the IDV twice; the figure typed here is the one that counts.
        if (isMotor && cleanDetails.idv) cleanDetails.idv = Number(form.sumAssured) || undefined;
      }
      const payload: any = {
        investorId: investor.id,
        ...(careFirm && ownerId && ownerId !== (editId ? savedOwner?.id : undefined) && owners.length ? { soldByUserId: ownerId } : {}),
        ...(careFirm && renewsId && !linked ? { renewedFromId: renewsId } : {}),
        policyNumber: form.policyNumber || undefined,
        insurer: form.insurer,
        planName: form.planName,
        policyType: form.policyType,
        livesCovered: Number(form.livesCovered) || 1,
        // Individual: the members' total. With none typed, the figure on record stays.
        sumAssured: membersTotal ?? (form.sumAssured ? Number(form.sumAssured) : undefined),
        annualPremium: annualPremium ?? undefined,
        commissionPaisa: form.commission ? Number(form.commission) : undefined,
        premiumFrequency: form.premiumFrequency,
        premiumPayingTermYears: form.premiumPayingTermYears
          ? Number(form.premiumPayingTermYears)
          : undefined,
        policyTermYears: form.policyTermYears ? Number(form.policyTermYears) : undefined,
        policyStartDate: form.policyStartDate || undefined,
        maturityDate: form.maturityDate || undefined,
        // A general policy ends once a year: with no other date typed, it is due for renewal on the day it ends.
        nextPremiumDueDate: form.nextPremiumDueDate || (careFirm && side === "general" && form.premiumFrequency === "annual" ? form.maturityDate : "") || undefined,
        // Primary nominee (first table row) → policy columns; full list stays in details.nominees.
        nomineeName: showNominee ? (((details.nominees as any[])?.[0]?.name) || form.nomineeName || undefined) : undefined,
        nomineeRelation: showNominee ? (((details.nominees as any[])?.[0]?.relation) || form.nomineeRelation || undefined) : undefined,
        nomineeShare: Number((details.nominees as any[])?.[0]?.share) || Number(form.nomineeShare) || 100,
        status: form.status,
        remarks: form.remarks || undefined,
        details: Object.keys(cleanDetails).length ? cleanDetails : undefined,
      };

      const res = await fetch(editId ? `/api/insurance/${editId}` : "/api/insurance", {
        method: editId ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const j = await res.json();
      if (!res.ok) {
        setErr(j.error ?? `Save failed (${res.status})`);
        return;
      }
      if (j.renewed) notify.success(`${j.renewed} is marked as renewed.`);
      const unsaved = await policyCopy.attach(editId || j.id);
      if (unsaved) notify.error(`The policy is saved, but its file is not: ${unsaved}`);
      router.push(withSegment(`/dashboard/insurance/${editId || j.id}`, side));
    } catch (e: any) {
      setErr(e.message || "Save failed.");
    } finally {
      setBusy(false);
    }
  }

  // Section 5's columns — a table for most firms, one card per member for the Client-list one.
  const memberColumns: React.ComponentProps<typeof TableEditor>["columns"] =
    kind === "life"
      ? [
          {
            key: "name",
            label: "Life assured",
            ...(lifeFromClients
              ? {
                  width: "min-w-48",
                  render: (r: Record<string, any>, i: number) => (
                    <button
                      type="button"
                      onClick={() => setPicking({ index: i })}
                      className="input-base text-xs py-1 text-left w-full"
                      title="Choose from the Client list"
                    >
                      {memberName(r) || <span className="text-muted-foreground">Choose client…</span>}
                      {memberName(r) && !r.investorId && (
                        <span className="block text-2xs text-amber-700">Not linked to a client — choose</span>
                      )}
                    </button>
                  ),
                }
              : {}),
          },
          { key: "gender", label: "Gender", width: "w-20" },
          { key: "dob", label: "DOB", width: "w-28" },
          // Age is worked out from the date of birth, never typed.
          {
            key: "age",
            label: "Age",
            width: "w-16",
            ...(lifeFromClients
              ? { render: (r: Record<string, any>) => <span className="text-xs tabular-nums px-2">{ageFromDob(String(r?.dob ?? "")) || String(r?.age ?? "") || "—"}</span> }
              : {}),
          },
          { key: "relation", label: "Relation to policyholder", width: "w-40" },
        ]
      : kind === "travel"
        ? [
            { key: "name", label: "Traveller" },
            { key: "gender", label: "Gender", width: "w-20" },
            { key: "dob", label: "DOB", width: "w-28" },
            { key: "passportNo", label: "Passport no.", width: "w-32" },
            { key: "relation", label: "Relation", width: "w-24" },
          ]
        : kind === "accident"
          ? [
              { key: "name", label: "Insured person" },
              { key: "gender", label: "Gender", width: "w-20" },
              { key: "dob", label: "DOB", width: "w-28" },
              { key: "occupation", label: "Occupation", width: "w-32" },
              { key: "relation", label: "Relation", width: "w-24" },
              { key: "sumInsured", label: "Sum insured (₹)", width: "w-32" },
            ]
          : [
              {
                key: "name",
                label: "Member name",
                ...(clientMembers
                  ? {
                      width: "min-w-48",
                      render: (r: Record<string, any>, i: number) => (
                        <button
                          type="button"
                          onClick={() => setPicking({ index: i })}
                          className="input-base text-xs py-1 text-left w-full"
                          title="Choose from the Client list"
                        >
                          {memberName(r) || <span className="text-muted-foreground">Choose client…</span>}
                          {memberName(r) && !r.investorId && (
                            <span className="block text-2xs text-amber-700">Not linked to a client — choose</span>
                          )}
                        </button>
                      ),
                    }
                  : {}),
              },
              ...(perMemberSum ? [{ key: "sumInsured", label: "Sum insured (₹)", width: "w-32" }] : []),
              { key: "customerId", label: "Customer ID", width: "w-28" },
              { key: "planOpted", label: "Plan opted", width: "w-28" },
              { key: "subPlanOpted", label: "Sub plan opted", width: "w-28" },
              { key: "gender", label: "Gender", width: "w-20" },
              { key: "dob", label: "DOB", width: "w-28" },
              { key: "age", label: "Age", width: "w-16" },
              { key: "relation", label: "Relation", width: "w-24" },
              { key: "firstInceptionDate", label: "First policy inception", width: "w-32" },
              // The nominee is for the whole policy (section Nominees); no address per member.
              ...(clientMembers
                ? []
                : [
                    { key: "insuredAddress", label: "Insured address", width: "w-44", type: "textarea" as const },
                    { key: "nominee", label: "Nominee & relation" },
                  ]),
              ...(extraFields ? [MEMBER_PREMIUM_COLUMN] : []),
            ];
  const memberNames = rowsOf("insuredMembers").map(memberName);
  const strayCoverLines = clientMembers ? splitCoverLines(rowsOf("sumInsuredCovers"), memberNames).others : [];
  const strayOptional = splitOptionalCovers(clientMembers ? rowsOf("optionalCovers") : [], memberNames);
  function removeMember(i: number) {
    const covers = removeMemberCovers(
      { sumInsuredCovers: rowsOf("sumInsuredCovers"), optionalCovers: rowsOf("optionalCovers") },
      memberNames, i,
    );
    setDetails((s) => ({ ...s, ...covers, insuredMembers: rowsOf("insuredMembers").filter((_, idx) => idx !== i) }));
  }

  const premiumDetails = (
    <>
      <TableEditor
        columns={[
          { key: "description", label: "Description" },
          { key: "amount", label: "Amount (₹)", width: "w-32" },
        ]}
        rows={rowsOf("premiumBreakdown")}
        onChange={setPremiumRows}
      />
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <Field label="Gross premium (₹)" type="number" placeholder="" value={d("grossPremium")} setValue={(v) => setD("grossPremium", v)} />
        <Field label="Financial year" placeholder="YYYY-YYYY" value={d("financialYear")} setValue={(v) => setD("financialYear", v)} />
        {isHealth && (
          <Field label="80-D amount (₹)" type="number" placeholder="" value={d("eightyDAmount")} setValue={(v) => setD("eightyDAmount", v)} />
        )}
      </div>
    </>
  );

  return (
    <div className="space-y-4 max-w-5xl">
      <Link
        href={editId ? withSegment(`/dashboard/insurance/${editId}`, opened) : registerHref(opened ? side : null)}
        className="text-sm text-muted-foreground hover:underline hover:text-foreground flex items-center gap-1 transition-colors"
      >
        <ChevronLeft className="size-4" /> Back to {editId ? "policy details" : "policies"}
      </Link>

      <PageHeaderCard title={<><Shield className="size-6 text-muted-foreground" /> {editId ? "Edit" : "Add"} {side} insurance policy</>} />

      {/* Life or General: the type list and the sections follow this. */}
      <div className="inline-flex rounded-lg border bg-secondary/40 p-0.5 gap-0.5 text-sm" role="group" aria-label="Life or General Insurance">
        {SEGMENTS.map((x) => (
          <button
            key={x}
            type="button"
            aria-pressed={side === x}
            onClick={() => { if (side !== x) pickType(DEFAULT_TYPE[x]); }}
            className={`px-3 py-1.5 rounded-md font-medium ${side === x ? "bg-card shadow-sm" : "text-muted-foreground"}`}
          >
            {SEGMENT_LABEL[x]}
          </button>
        ))}
      </div>

      {/* 0. Document auto-fill — upload a policy PDF/image → native read + OCR
          fills the fields for review. Available for both new AND edit (it only
          overwrites the fields the document actually contains). */}
      <div
          className={`card-surface p-5 border-2 border-dashed transition-colors ${dragOver ? "border-brand-cyan bg-brand-cyan-light/20" : "border-border"
            }`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files?.[0];
            if (f) onFile(f);
          }}
        >
          <AiDocumentConsentDialog
            open={consentFor !== null}
            fileName={consentFor?.name}
            onCancel={() => setConsentFor(null)}
            onConfirm={() => {
              const f = consentFor;
              setConsentFor(null);
              if (f) void extractFile(f, true);
            }}
          />
          <input
            ref={fileRef}
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onFile(f);
              e.target.value = "";
            }}
          />
          <div className="flex flex-col items-center text-center gap-2 py-2">
            {extracting ? (
              <ExtractionTimeline progress={progress} />
            ) : (
              <>
                <UploadCloud className="size-8 text-brand-cyan" />
                <button type="button" onClick={() => fileRef.current?.click()} className="btn-primary mt-1">
                  <Sparkles className="size-4" /> Upload policy → auto-fill
                </button>
                <div className="text-xs text-muted-foreground">
                  Drag &amp; drop a PDF, JPG, or PNG — max 25MB. We read the document and fill the form for you to review.
                </div>
                <div className="flex items-center gap-1 text-2xs text-muted-foreground/80">
                  <Lock className="size-3" /> {careFirm ? "Reviewed before saving · the file is kept on the policy." : "Reviewed before saving · the file isn’t stored."}
                  {aiReader && " · Read by our AI service provider only after you confirm."}
                </div>
                {policyCopy.name && (
                  <div className="flex max-w-full items-center gap-2 text-xs">
                    <span className="truncate font-medium">{policyCopy.name}</span>
                    <button type="button" className="font-medium text-primary hover:underline" onClick={() => policyCopy.keep(null)}>Remove</button>
                  </div>
                )}
              </>
            )}
          </div>

          {otherSideType && segmentOfType(otherSideType) !== side && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-warning/50 bg-warning/5 px-3 py-2 text-xs">
              <AlertTriangle className="size-3.5 shrink-0 text-amber-700" />
              <span>
                This document reads as a {POLICY_TYPES.find(([k]) => k === otherSideType)?.[1] ?? otherSideType} policy,
                which belongs to {SEGMENT_LABEL[segmentOfType(otherSideType)]}.
              </span>
              <button type="button" onClick={() => pickType(otherSideType)} className="btn-secondary ml-auto text-xs px-2.5 py-1">
                Switch to {SEGMENT_LABEL[segmentOfType(otherSideType)]}
              </button>
            </div>
          )}

          {extractMsg && (
            <div className="mt-3 rounded-lg border border-brand-cyan/30 bg-brand-cyan-light/20 px-3 py-2 text-xs space-y-1">
              <div className="flex items-center gap-1.5 font-medium text-brand-cyan-deep">
                <Sparkles className="size-3.5" />
                Auto-filled {extractMsg.filled} field{extractMsg.filled === 1 ? "" : "s"} — please review before saving.
              </div>
              {extractMsg.lowConf.length > 0 && (
                <div className="text-amber-700 flex items-start gap-1.5">
                  <AlertTriangle className="size-3.5 mt-px shrink-0" />
                  <span>Double-check: {extractMsg.lowConf.join(", ")}.</span>
                </div>
              )}
              {extractMsg.warnings.map((w, i) => (
                <div key={i} className="text-muted-foreground">• {w}</div>
              ))}
            </div>
          )}
      </div>

      {/* 1. Policyholder */}
      <Section title="1. Policyholder">
        <InvestorLookup
          value={investor?.id ?? null}
          displayName={investor?.name ?? null}
          onSelect={(id, name) => {
            setInvestor({ id, name });
            void fillFromClient(id);
          }}
          onClear={() => { setInvestor(null); setClientInfo(null); }}
          placeholder="Search client by name, PAN, mobile…"
          required
        />
        <PolicyFamilyPanel
          holderId={investor?.id ?? null}
          onPickHolder={(id, name) => { setInvestor({ id, name }); void fillFromClient(id); }}
          onAddInsured={addInsuredFromFamily}
          onAddNominee={addNomineeFromFamily}
          insuredNames={rowsOf("insuredMembers").map((r) => String(r?.name ?? ""))}
          nomineeNames={rowsOf("nominees").map((r) => String(r?.name ?? ""))}
          canInsured={hasPeople}
          canNominee={showNominee}
          insuredLabel={kind === "life" ? "life assured" : kind === "travel" ? "traveller" : kind === "accident" ? "insured person" : "insured member"}
        />
      </Section>

      {/* 2. Plan details */}
      <Section title="2. Plan details">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="policy-insurer" className="block text-xs font-medium mb-1">Insurer *</label>
            <InsurerField id="policy-insurer" value={form.insurer} onChange={(v) => set("insurer", v)} sections={[side]} />
          </div>
          <div className="col-span-2">
            <Field
              label="Plan name *"
              placeholder="Click 2 Protect Super"
              value={form.planName}
              setValue={(v) => set("planName", v)}
            />
          </div>
          <Field
            label="Policy number"
            placeholder="HD123456789"
            value={form.policyNumber}
            setValue={(v) => set("policyNumber", v)}
          />
          {careFirm ? (
            <>
              <Select
                label="Policy *" value={careProduct}
                setValue={(v) => { setD("product", v); if (!variantsFor(v).includes(d("planVariant"))) setD("planVariant", ""); pickType(typeOfProduct(v) ?? form.policyType); }}
              >
                {productsOf(side).map((p) => <option key={p.label} value={p.label}>{p.label}</option>)}
              </Select>
              <Select
                label="Policy type" value={d("planVariant")}
                setValue={(v) => { setD("planVariant", v); for (const [k, x] of Object.entries(variantFills(careProduct, v))) setD(k, x); }}
              >
                <option value="">Select…</option>
                {variantsFor(careProduct, details.planVariant).map((v) => <option key={v} value={v}>{v}</option>)}
              </Select>
            </>
          ) : (
          <Select label="Policy type *" value={form.policyType} setValue={pickType}>
            {POLICY_TYPES.filter(([k]) => segmentOfType(k) === side).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>
          )}
          <Select label="Business type" value={d("businessType")} setValue={(v) => setD("businessType", v)}>
            <option value="">Select…</option>
            <option value="new">New</option>
            <option value="renewal">Renewal</option>
            <option value="portability">Portability</option>
          </Select>
          {careFirm && !linked && renewable.length > 0 && (
            <Select label="Renews policy" value={renewsId} setValue={(v) => { setRenewsId(v); if (v && d("businessType") !== "portability") setD("businessType", "renewal"); }}>
              <option value="">None</option>
              {renewable.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </Select>
          )}
          {careFirm && owners.length > 0 && (
            <Select label="Owner" value={ownerId} setValue={setOwnerId}>
              {!ownerId && <option value="">{editId ? "Not set" : "Me"}</option>}
              {savedOwner && !owners.some((o) => o.id === savedOwner.id) && <option value={savedOwner.id}>{savedOwner.name}</option>}
              {owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </Select>
          )}
          {careFirm && ([["withUs", "Policy with us"], ["renewable", "Renewable"]] as const).map(([k, label]) => (
            <Select key={k} label={label} value={saysNo(details[k]) ? "No" : "Yes"} setValue={(v) => setD(k, v)}>
              <option value="Yes">Yes</option>
              <option value="No">No</option>
            </Select>
          ))}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {!perMemberSum && (
            <Field
              label={sumLabel}
              type="number"
              placeholder="1000000"
              value={form.sumAssured}
              setValue={(v) => set("sumAssured", v)}
            />
          )}
          <Select
            label="Premium frequency"
            value={form.premiumFrequency}
            setValue={(v) => set("premiumFrequency", v)}
          >
            <option value="single">Single-pay</option>
            <option value="annual">Annual</option>
            <option value="semi_annual">Semi-annual</option>
            <option value="quarterly">Quarterly</option>
            <option value="monthly">Monthly</option>
          </Select>
          <Field
            label={premiumFieldLabel(form.premiumFrequency)}
            type="number"
            placeholder="10000"
            value={form.premiumAmount}
            setValue={(v) => set("premiumAmount", v)}
          />
          {askCommission && (
            <Field
              label="Commission (₹)"
              type="number"
              placeholder="e.g. 5400"
              value={form.commission}
              setValue={(v) => set("commission", v)}
            />
          )}
        </div>
        {annualPremium != null && (
          <div className="rounded-lg bg-brand-cyan-light/30 border border-brand-cyan/20 px-3 py-2 text-xs flex items-center gap-2">
            <IndianRupee className="size-3.5 text-brand-cyan-deep" />
            <span>
              {eachPeriod(form.premiumFrequency) ? (
                <>
                  You pay <strong className="tabular-nums">{formatINR(parseFloat(form.premiumAmount))}</strong>{" "}
                  {eachPeriod(form.premiumFrequency)} — <strong className="tabular-nums">{formatINR(Math.round(annualPremium))}</strong> a year
                </>
              ) : (
                <>
                  Premium <strong className="tabular-nums">{formatINR(annualPremium)}</strong>
                  {form.premiumFrequency === "single" ? ", paid once" : " a year"}
                </>
              )}
            </span>
          </div>
        )}
      </Section>

      {/* 3. Schedule */}
      <Section title="3. Schedule">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <DateField
            label="Policy start"
            value={form.policyStartDate}
            setValue={(v) => set("policyStartDate", v)}
          />
          <Field
            label={premiumYears ? PREMIUM_YEARS_LABEL : "Policy term (years)"}
            type="number"
            placeholder={isLife ? "30" : "1"}
            value={form.policyTermYears}
            setValue={(v) => set("policyTermYears", v)}
          />
          {showPPT && (
            <Field
              label="Premium paying term"
              type="number"
              placeholder="20"
              value={form.premiumPayingTermYears}
              setValue={(v) => set("premiumPayingTermYears", v)}
            />
          )}
          <DateField label="Policy issue date" value={d("policyIssueDate")} setValue={(v) => setD("policyIssueDate", v)} />
          <div className="flex flex-col">
            <DateField label={side === "life" ? "Maturity date" : "Expiry date"} value={form.maturityDate} setValue={(v) => set("maturityDate", v)} />
            <button
              type="button"
              onClick={() => autoFill("maturityDate")}
              className="text-2xs text-brand-cyan-deep hover:underline mt-1 text-left"
            >
              {premiumYears ? "⤷ Auto from start + years paid" : "⤷ Auto from start + term"}
            </button>
          </div>
          <div className="flex flex-col">
            <DateField
              label="Next premium / renewal due"
              value={form.nextPremiumDueDate}
              setValue={(v) => set("nextPremiumDueDate", v)}
            />
            {(premiumYears || lifeDue) && (
              <button
                type="button"
                onClick={() => autoFill("nextPremiumDueDate")}
                className="text-2xs text-brand-cyan-deep hover:underline mt-1 text-left"
              >
                {lifeDue ? "⤷ Auto from start + premium paying term − 1 day" : "⤷ Auto from start + years paid − 1 day"}
              </button>
            )}
          </div>
          {asksBasis && (
            <Select label={POLICY_BASIS_LABEL} value={basis} setValue={(v) => setD("familyFloater", floaterValue(v))}>
              <option value="">Select…</option>
              <option value="individual">Individual</option>
              <option value="floater">Floater</option>
            </Select>
          )}
        </div>
      </Section>

      {/* 4. Proposer (if different) + Status + remarks */}
      <Section title="4. Proposer, status & remarks">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <Field
            label="Proposer name"
            placeholder="If different from policyholder"
            value={d("proposerName")}
            setValue={(v) => setD("proposerName", v)}
          />
          <Select label="Status" value={form.status} setValue={(v) => set("status", v)}>
            <option value="proposed">Proposed</option>
            <option value="in_underwriting">In underwriting</option>
            <option value="active">Active</option>
            <option value="lapsed">Lapsed</option>
            <option value="matured">Matured</option>
            <option value="surrendered">Surrendered</option>
            <option value="cancelled">Cancelled</option>
          </Select>
          <Field label="Proposer customer ID" placeholder="If different" value={d("proposerCustomerId")} setValue={(v) => setD("proposerCustomerId", v)} />
          <Field label="Proposer phone" placeholder="" value={d("proposerPhone")} setValue={(v) => setD("proposerPhone", v)} />
          <Field label="Proposer email" type="email" placeholder="" value={d("proposerEmail")} setValue={(v) => setD("proposerEmail", v)} />
        </div>

        {/* Same-address toggle */}
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={!!details.proposerSameAddress}
            onChange={(e) => setD("proposerSameAddress", e.target.checked)}
          />
          Proposer address same as policyholder
        </label>
        {proposerFirm && details.proposerSameAddress && proposerAddress && (
          <p className="text-sm text-muted-foreground">{proposerAddress}</p>
        )}
        {!details.proposerSameAddress && (
          <>
            <Field label="Proposer address — line 1" value={d("proposerAddressLine1")} setValue={(v) => setD("proposerAddressLine1", v)} />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Field label="City" value={d("proposerCity")} setValue={(v) => setD("proposerCity", v)} />
              <Field label="State" value={d("proposerState")} setValue={(v) => setD("proposerState", v)} />
              <Field label="Postal code" value={d("proposerPostalCode")} setValue={(v) => setD("proposerPostalCode", v)} />
              <Field label="Country" value={d("proposerCountry") || "India"} setValue={(v) => setD("proposerCountry", v)} />
            </div>
          </>
        )}

        <Field
          label="Remarks"
          placeholder="Notes — surrender value, rider details, claim history…"
          value={form.remarks}
          setValue={(v) => set("remarks", v)}
        />

      </Section>

      {/* The people the policy covers — columns follow the kind of policy. */}
      {hasPeople && (
      <Section
        title={`5. ${kind === "life" ? "Life assured" : kind === "travel" ? "Travellers" : kind === "accident" ? "Insured persons" : "Insured member details"}`}
      >
        {clientMembers ? (
          <MemberDetailCards
            members={rowsOf("insuredMembers")}
            fields={memberColumns}
            individual={perMemberSum}
            coverLines={rowsOf("sumInsuredCovers")}
            optionalCovers={rowsOf("optionalCovers")}
            onMembers={(r) => setD("insuredMembers", r)}
            onAdd={() => setPicking({ index: null })}
            onRemove={removeMember}
            onCoverLines={(r) => setD("sumInsuredCovers", r)}
            onOptionalCovers={(r) => setD("optionalCovers", r)}
          />
        ) : (
          <TableEditor
            columns={memberColumns}
            rows={rowsOf("insuredMembers")}
            onChange={(r) => setD("insuredMembers", r)}
            {...(lifeFromClients ? { onAdd: () => setPicking({ index: null }), addLabel: "Add life assured" } : {})}
          />
        )}
        {clientMembers && strayCoverLines.length > 0 && (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">Cover lines not matched to a member — type a member’s name exactly to move a line onto their card.</p>
            <TableEditor
              columns={COVER_LINE_COLUMNS}
              rows={strayCoverLines}
              onChange={(r) => setD("sumInsuredCovers", [...splitCoverLines(rowsOf("sumInsuredCovers"), memberNames).owned, ...r])}
            />
          </div>
        )}
        {clientMembers && strayOptional.others.length > 0 && (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">Optional covers not matched to a member — type a member’s name exactly to move a row onto their card.</p>
            <TableEditor
              columns={[{ key: "member", label: "Member name" }, ...strayOptional.covers.map((c) => ({ key: c, label: c }))]}
              rows={strayOptional.others.map((r) => ({ ...r, member: coverRowMember(r) }))}
              onChange={(r) => setD("optionalCovers", [...strayOptional.byMember.values(), ...r])}
            />
          </div>
        )}
        {pickFromClients && picking && (
          <MemberPickerDialog
            name={picking.index == null ? "" : memberName(rowsOf("insuredMembers")[picking.index])}
            taken={rowsOf("insuredMembers").flatMap((r, i) => (i !== picking.index && r.investorId ? [String(r.investorId)] : []))}
            holderId={investor?.id ?? null}
            onClose={() => setPicking(null)}
            onPick={(member) => {
              if (picking.index != null) {
                const covers = renameMemberCovers(
                  { sumInsuredCovers: rowsOf("sumInsuredCovers"), optionalCovers: rowsOf("optionalCovers") },
                  memberNames, picking.index, member.name,
                );
                setDetails((s) => ({ ...s, ...covers }));
              }
              setD("insuredMembers", placeMember(rowsOf("insuredMembers"), picking.index, member));
              setPicking(null);
              setErr(null);
            }}
          />
        )}
        {perMemberSum && (
          <p className="text-xs text-muted-foreground">
            {membersTotal != null ? (
              <>Total of members: <strong className="tabular-nums text-foreground">{formatINR(membersTotal)}</strong> — saved as the policy’s sum insured.</>
            ) : form.sumAssured ? (
              <>The policy’s sum insured is <strong className="tabular-nums text-foreground">{formatINR(Number(form.sumAssured))}</strong>. Enter each member’s own — their total replaces it.</>
            ) : (
              "Enter each member’s sum insured."
            )}
          </p>
        )}
        {clientMembers && (
          <div className="space-y-3 border-t pt-3">
            <h3 className="text-sm font-semibold">Premium details</h3>
            {premiumDetails}
          </div>
        )}
      </Section>
      )}

      {/* 6. Type-specific details (riders, vehicle, trip, property, health cover…) */}
      {isMotor && (
        <Section title={`${nType}. Vehicle & motor cover`}>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <Field label="Vehicle reg. no." placeholder="GJ01AB1234" value={d("vehicleRegNo")} setValue={(v) => setD("vehicleRegNo", v)} />
            <Field label="Make / model" placeholder="Maruti Swift" value={d("makeModel")} setValue={(v) => setD("makeModel", v)} />
            <Field label="Variant" placeholder="VXi" value={d("variant")} setValue={(v) => setD("variant", v)} />
            <Select label="Fuel type" value={d("fuelType")} setValue={(v) => setD("fuelType", v)}>
              <option value="">Select…</option>
              <option value="petrol">Petrol</option>
              <option value="diesel">Diesel</option>
              <option value="cng">CNG / LPG</option>
              <option value="electric">Electric</option>
              <option value="hybrid">Hybrid</option>
            </Select>
            <Field label="Manufacturing year" type="number" placeholder="2022" value={d("manufacturingYear")} setValue={(v) => setD("manufacturingYear", v)} />
            <Field label="RTO location" placeholder="Ahmedabad" value={d("rtoLocation")} setValue={(v) => setD("rtoLocation", v)} />
            <Field label="Engine no." placeholder="" value={d("engineNo")} setValue={(v) => setD("engineNo", v)} />
            <Field label="Chassis no." placeholder="" value={d("chassisNo")} setValue={(v) => setD("chassisNo", v)} />
            <div className="grid grid-cols-2 gap-3">
              <Field label="CC" type="number" placeholder="1197" value={d("cubicCapacity")} setValue={(v) => setD("cubicCapacity", v)} />
              <Field label="Seats" type="number" placeholder="5" value={d("seatingCapacity")} setValue={(v) => setD("seatingCapacity", v)} />
            </div>
            <Select label="Cover type" value={d("coverType")} setValue={(v) => setD("coverType", v)}>
              <option value="">Select…</option>
              <option value="comprehensive">Comprehensive</option>
              <option value="third_party">Third-party</option>
              <option value="od_only">Own-damage only</option>
            </Select>
            <Field label="NCB %" type="number" placeholder="20" value={d("ncbPercent")} setValue={(v) => setD("ncbPercent", v)} />
            <Field label="Financier (hypothecation)" placeholder="Bank, if on loan" value={d("financier")} setValue={(v) => setD("financier", v)} />
            <Field label="OD premium (₹)" type="number" placeholder="" value={d("odPremium")} setValue={(v) => setD("odPremium", v)} />
            <Field label="TP premium (₹)" type="number" placeholder="" value={d("tpPremium")} setValue={(v) => setD("tpPremium", v)} />
            <label className="flex items-center gap-2 mt-6 text-sm">
              <input type="checkbox" checked={!!details.paOwnerDriver} onChange={(e) => setD("paOwnerDriver", e.target.checked)} />
              PA cover for owner-driver
            </label>
            <div>
              <label htmlFor="previous-insurer" className="block text-xs font-medium mb-1">Previous insurer</label>
              <InsurerField id="previous-insurer" value={d("previousInsurer")} onChange={(v) => setD("previousInsurer", v)} sections={["general"]} />
            </div>
            <Field label="Previous policy no." placeholder="" value={d("previousPolicyNo")} setValue={(v) => setD("previousPolicyNo", v)} />
          </div>
          <div>
            <div className="text-xs font-medium mb-1.5">Add-ons</div>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {MOTOR_ADD_ONS.map(([k, l]) => {
                const on = Array.isArray(details.addOns) && (details.addOns as string[]).includes(k);
                return (
                  <label key={k} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={(e) => {
                        const cur = Array.isArray(details.addOns) ? (details.addOns as string[]) : [];
                        setD("addOns", e.target.checked ? [...cur, k] : cur.filter((x) => x !== k));
                      }}
                    />
                    {l}
                  </label>
                );
              })}
            </div>
          </div>
          <p className="text-2xs text-muted-foreground">
            For motor, the IDV is captured in the “{sumLabel}” field above.
          </p>
        </Section>
      )}

      {kind === "life" && (
        <Section title={`${nType}. Riders`}>
          <TableEditor
            columns={[
              { key: "name", label: "Rider" },
              { key: "sumAssured", label: "Sum assured (₹)", width: "w-36" },
              { key: "premium", label: "Premium (₹)", width: "w-32" },
              { key: "termYears", label: "Term (yrs)", width: "w-24" },
            ]}
            rows={rowsOf("riders")}
            onChange={(r) => setD("riders", r)}
          />
          <p className="text-2xs text-muted-foreground mt-1">E.g. accidental death benefit, critical illness, waiver of premium.</p>
        </Section>
      )}

      {kind === "travel" && (
        <Section title={`${nType}. Trip details`}>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="col-span-2">
              <Field label="Destination(s)" placeholder="Schengen, USA…" value={d("destination")} setValue={(v) => setD("destination", v)} />
            </div>
            <DateField label="Trip start" value={d("tripStart")} setValue={(v) => setD("tripStart", v)} />
            <DateField label="Trip end" value={d("tripEnd")} setValue={(v) => setD("tripEnd", v)} />
            <Select label="Trip type" value={d("tripType")} setValue={(v) => setD("tripType", v)}>
              <option value="">Select…</option>
              <option value="single">Single trip</option>
              <option value="multi">Multi-trip (annual)</option>
              <option value="student">Student</option>
            </Select>
          </div>
        </Section>
      )}

      {kind === "property" && (
        <Section title={`${nType}. Property details`}>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <Select label="Property type" value={d("propertyType")} setValue={(v) => setD("propertyType", v)}>
              <option value="">Select…</option>
              <option value="flat">Flat / apartment</option>
              <option value="independent_house">Independent house</option>
              <option value="shop">Shop / office</option>
              <option value="factory">Factory / godown</option>
              <option value="other">Other</option>
            </Select>
            <Field label="Building value (₹)" type="number" placeholder="" value={d("buildingValue")} setValue={(v) => setD("buildingValue", v)} />
            <Field label="Contents value (₹)" type="number" placeholder="" value={d("contentsValue")} setValue={(v) => setD("contentsValue", v)} />
          </div>
          <Field label="Property address" placeholder="Leave blank if same as the policyholder's address" value={d("propertyAddress")} setValue={(v) => setD("propertyAddress", v)} />
          <Field label="Financier (hypothecation)" placeholder="Bank, if on loan" value={d("financier")} setValue={(v) => setD("financier", v)} />
        </Section>
      )}

      {isHealth && (
        <Section title={`${nType}. Health cover details`}>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <Field
              label="Lives covered"
              type="number"
              placeholder="1"
              value={String(form.livesCovered)}
              setValue={(v) => set("livesCovered", Number(v) || 1)}
            />
            <Field label="Room-rent cap (₹)" type="number" placeholder="5000" value={d("roomRentCapInr")} setValue={(v) => setD("roomRentCapInr", v)} />
            <Field label="Co-pay %" type="number" placeholder="10" value={d("coPayPercent")} setValue={(v) => setD("coPayPercent", v)} />
            <Field
              label="Pre-existing waiting (months)"
              type="number"
              placeholder="36"
              value={d("preExistingWaitingMonths")}
              setValue={(v) => setD("preExistingWaitingMonths", v)}
            />
            {/* Asked as "Individual / Floater Policy" in Schedule for a firm that has it. */}
            {!asksBasis && (
              <label className="flex items-center gap-2 mt-6 text-sm">
                <input
                  type="checkbox"
                  checked={!!details.familyFloater}
                  onChange={(e) => setD("familyFloater", e.target.checked)}
                />
                Family floater
              </label>
            )}
          </div>
        </Section>
      )}

      {/* The firm's extra per-line fields (insuranceExtraFields) — what Zoho kept. */}
      {extraFields && extraBlockFor(form.policyType) && (
        <ExtraBlockSection
          block={extraBlockFor(form.policyType)!}
          d={d}
          raw={(k) => details[k]}
          setD={setD}
          rowsOf={rowsOf}
          livesCovered={String(form.livesCovered)}
          setLivesCovered={(v) => set("livesCovered", Number(v) || 1)}
        />
      )}

      {(kind === "general" || kind === "travel" || kind === "property" || kind === "accident") && (
        <Section title={kind === "general" || kind === "accident" ? `${nType}. Coverage details` : "Coverage notes"}>
          <label className="block">
            <div className="text-xs font-medium mb-1">Coverage notes</div>
            <textarea
              value={d("coverageNotes")}
              onChange={(e) => setD("coverageNotes", e.target.value)}
              placeholder="What's covered, exclusions, add-ons…"
              rows={3}
              className="input-base"
            />
          </label>
        </Section>
      )}

      {/* Nominees — multiple, hidden for motor. First row is the primary
          nominee (written to the policy's nominee columns); all rows are kept
          in details.nominees. Share % across nominees should total 100. */}
      {showNominee && (
        <Section title={`${nType + 1}. Nominees`}>
          <TableEditor
            columns={[
              { key: "name", label: "Nominee name" },
              { key: "relation", label: "Relation", width: "w-28" },
              { key: "share", label: "Share %", width: "w-20" },
              { key: "dob", label: "DOB", width: "w-32" },
              { key: "email", label: "Email" },
            ]}
            rows={rowsOf("nominees")}
            onChange={(r) => setD("nominees", r)}
          />
          <p className="text-2xs text-muted-foreground mt-1">
            Add one row per nominee. The first row is the primary nominee; shares should total 100%.
          </p>
        </Section>
      )}

      {/* Policyholder details & address */}
      <Section title="Policyholder details & address">
        {/* No second "Policyholder name" box: the policyholder is the client
            picked in section 1, saved as details.holderName on submit. Contact
            and address fill from that client record (editable). */}
        {investor && (
          <p className="text-xs text-muted-foreground">
            Policyholder: <span className="font-medium text-foreground">{investor.name}</span> — contact and address are taken from the client record; change them here only if the policy shows different details.
          </p>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Email ID" type="email" placeholder="" value={d("email")} setValue={(v) => setD("email", v)} />
          <Field type="tel" label="Mobile no" placeholder="" value={d("mobile")} setValue={(v) => setD("mobile", v)} />
        </div>
        <Field label="Address — street / line 1" placeholder="" value={d("addressLine1")} setValue={(v) => setD("addressLine1", v)} />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Field label="City" placeholder="" value={d("city")} setValue={(v) => setD("city", v)} />
          <Field label="State" placeholder="" value={d("state")} setValue={(v) => setD("state", v)} />
          <Field label="Postal code" placeholder="" value={d("postalCode")} setValue={(v) => setD("postalCode", v)} />
          <Field label="Country" placeholder="India" value={d("country") || "India"} setValue={(v) => setD("country", v)} />
        </div>
      </Section>

      {/* Sum insured & cover details (table) — health only: per-member covers,
          cumulative bonus and limits are a health schedule's layout. */}
      {isHealth && !clientMembers && (
      <Section title="Sum insured & cover details">
        <TableEditor
          columns={COVER_LINE_COLUMNS}
          rows={rowsOf("sumInsuredCovers")}
          onChange={(r) => setD("sumInsuredCovers", r)}
          headerRight={
            <button
              type="button"
              onClick={() => {
                const members = (rowsOf("insuredMembers") as any[]).map((m) => (m?.name ?? "").trim()).filter(Boolean);
                if (members.length === 0) return;
                const existing = rowsOf("sumInsuredCovers") as any[];
                const have = new Set(existing.map((r) => (r?.memberName ?? "").trim()));
                const add = members.filter((n) => !have.has(n)).map((n) => ({ memberName: n }));
                if (add.length) setD("sumInsuredCovers", [...existing, ...add]);
              }}
              className="text-xs text-brand-cyan-deep hover:underline inline-flex items-center gap-1"
            >
              <Plus className="size-3.5" /> Add a row per insured member
            </button>
          }
        />
      </Section>
      )}

      {/* Optional covers — member rows × dynamic cover columns (matches the
          insurer's printed matrix). Health only; motor has its add-ons above. */}
      {isHealth && !clientMembers && (
      <Section title="Optional covers">
        <OptionalCoversMatrix rows={rowsOf("optionalCovers")} onChange={(r) => setD("optionalCovers", r)} />
      </Section>
      )}

      {/* Premium details (table) — inside section 5 for the Client-list firm */}
      {!clientMembers && <Section title="Premium details">{premiumDetails}</Section>}

      {/* Exclusions (table) — health and travel schedules list them per member. */}
      {(isHealth || kind === "travel") && (
      <Section title="Exclusions">
        <TableEditor
          columns={[
            { key: "memberName", label: "Member name" },
            { key: "exclusion", label: "Exclusion" },
          ]}
          rows={rowsOf("exclusions")}
          onChange={(r) => setD("exclusions", r)}
        />
      </Section>
      )}

      {/* Agency & sourcing */}
      <Section title="Agency & sourcing">
        <AgencyPicker
          side={side}
          code={d("agencyCode")}
          name={d("agencyName")}
          onPick={(a) => (Object.keys(a) as Array<keyof typeof a>).forEach((k) => setD(k, a[k]))}
        />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Agency code" placeholder="" value={d("agencyCode")} setValue={(v) => setD("agencyCode", v)} />
          <Field label="Agency name" placeholder="Agent name" value={d("agencyName")} setValue={(v) => setD("agencyName", v)} />
          <Field label="Contact no" placeholder="" value={d("agencyContact")} setValue={(v) => setD("agencyContact", v)} />
          <Field label="Email ID" type="email" placeholder="" value={d("agencyEmail")} setValue={(v) => setD("agencyEmail", v)} />
          {commissionFlow && <AssociateField value={d("associate")} onChange={(v) => setD("associate", v)} />}
        </div>
      </Section>

      {extraFields && (
        <ExtraBlockSection block={PAYMENT_BLOCK} d={d} raw={(k) => details[k]} setD={setD} rowsOf={rowsOf} livesCovered="" setLivesCovered={() => {}} />
      )}

      {careFirm && (
        <Section title="More details">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {careFieldsFor(form.policyType, details).filter((f) => f.key !== "planVariant").map((f) => f.options ? (
              <Select key={f.key} label={f.label} value={d(f.key)} setValue={(v) => setD(f.key, v)}>
                <option value="">Select…</option>
                {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
              </Select>
            ) : (
              <Field key={f.key} label={f.label} type={f.money || f.count ? "number" : undefined} value={d(f.key)} setValue={(v) => setD(f.key, v)} />
            ))}
          </div>
        </Section>
      )}

      {/* Receipt, payment & tax */}
      <Section title="Receipt, payment & tax">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <Field label="Receipt no" placeholder="" value={d("receiptNo")} setValue={(v) => setD("receiptNo", v)} />
          <DateField label="Receipt date" value={d("receiptDate")} setValue={(v) => setD("receiptDate", v)} />
          <Field label="Business channel" placeholder="Agent / Broker / Direct" value={d("businessChannel")} setValue={(v) => setD("businessChannel", v)} />
          <Field label="Tax invoice no" placeholder="" value={d("taxInvoiceNo")} setValue={(v) => setD("taxInvoiceNo", v)} />
          <DateField label="Tax invoice date" value={d("taxInvoiceDate")} setValue={(v) => setD("taxInvoiceDate", v)} />
          <Field label="GSTIN / PAN" placeholder="" value={d("gstin")} setValue={(v) => setD("gstin", v)} />
        </div>
        <Field
          label="Payment details"
          placeholder=""
          value={d("paymentDetails")}
          setValue={(v) => setD("paymentDetails", v)}
        />
      </Section>

      {/* Save — at the very bottom, after every section, and kept in reach while scrolling */}
      <div className="sticky bottom-0 z-20 -mx-1 border-t border-border bg-background/95 px-1 py-3 backdrop-blur">
        {err && (
          <div className="mb-2 rounded-lg border border-destructive/30 bg-destructive/5 text-destructive text-sm px-3 py-2">
            {err}
          </div>
        )}
        <div className="flex items-center justify-end gap-2">
          {(!investor || !form.insurer || !form.planName) && (
            <span className="mr-auto text-xs text-muted-foreground">
              To save: pick the client{!form.insurer ? ", the insurer" : ""}{!form.planName ? " and the plan name" : ""}.
            </span>
          )}
          <Link href={editId ? withSegment(`/dashboard/insurance/${editId}`, opened) : registerHref(opened ? side : null)} className="btn-secondary">
            Cancel
          </Link>
          <button
            type="button"
            onClick={save}
            disabled={busy || extracting || !investor || !form.insurer || !form.planName}
            className="btn-primary"
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
            {busy ? "Saving…" : editId ? "Update policy" : "Save policy"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** One block of the firm's extra fields: a grid of fields, then its tables. */
function ExtraBlockSection({
  block,
  d,
  raw,
  setD,
  rowsOf,
  livesCovered,
  setLivesCovered,
}: {
  block: ExtraBlock;
  d: (k: string) => string;
  /** The stored value as it is (a "multi" field keeps an array). */
  raw: (k: string) => unknown;
  setD: (k: string, v: any) => void;
  rowsOf: (k: string) => Record<string, any>[];
  livesCovered: string;
  setLivesCovered: (v: string) => void;
}) {
  return (
    <Section title={block.title}>
      {block.fields.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {block.fields.map((f) => {
            const value = f.formKey === "livesCovered" ? livesCovered : d(f.key);
            const setValue = f.formKey === "livesCovered" ? setLivesCovered : (v: string) => setD(f.key, v);
            const cell =
              f.type === "multi" ? (
                <MultiPick label={f.label} options={f.options ?? []} value={raw(f.key)} setValue={(v) => setD(f.key, v.length ? v : undefined)} />
              ) : f.type === "date" ? (
                <DateField label={f.label} value={value} setValue={setValue} />
              ) : f.type === "select" ? (
                <Select label={f.label} value={value} setValue={setValue}>
                  <option value="">Select…</option>
                  {f.options?.map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                  {value && !f.options?.some(([k]) => k === value) && <option value={value}>{value}</option>}
                </Select>
              ) : (
                <Field label={f.label} type={f.type === "number" ? "number" : "text"} placeholder={f.placeholder} value={value} setValue={setValue} />
              );
            return (
              <div key={f.key} className={f.wide ? "sm:col-span-3" : undefined}>
                {cell}
              </div>
            );
          })}
        </div>
      )}
      {block.tables?.map((t) => (
        <div key={t.key}>
          {block.fields.length > 0 && <div className="text-xs font-medium mb-1.5">{t.label}</div>}
          <TableEditor columns={t.columns} rows={rowsOf(t.key)} onChange={(r) => setD(t.key, r)} />
        </div>
      ))}
    </Section>
  );
}

/** Several of a short list (motor add-ons), stored as an array; a value outside the list is kept. */
function MultiPick({ label, options, value, setValue }: { label: string; options: [string, string][]; value: unknown; setValue: (v: string[]) => void }) {
  const chosen = Array.isArray(value) ? value.map(String) : typeof value === "string" && value ? value.split(/\s*,\s*/) : [];
  const all: [string, string][] = [...options, ...chosen.filter((c) => !options.some(([k]) => k === c)).map((c): [string, string] => [c, c])];
  return (
    <div>
      <div className="text-xs font-medium mb-1">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {all.map(([k, l]) => (
          <label key={k} className="flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs">
            <input
              type="checkbox"
              checked={chosen.includes(k)}
              onChange={() => setValue(chosen.includes(k) ? chosen.filter((c) => c !== k) : [...chosen, k])}
            />
            {l}
          </label>
        ))}
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="card-surface p-5 space-y-3">
      <div className="flex items-center gap-2">
        <div className="h-4 w-1 rounded-full brand-bar" />
        <h2 className="section-title">{title}</h2>
      </div>
      {children}
    </div>
  );
}

function Field({
  label,
  value,
  setValue,
  type = "text",
  placeholder,
}: {
  label: string;
  value: string;
  setValue: (v: string) => void;
  type?: string;
  placeholder?: string;
}) {
  return (
    <label className="block">
      <div className="text-xs font-medium mb-1">{label}</div>
      {type === "tel" ? <PhoneField value={value} onChange={setValue} /> : (
      <input
        type={type}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={placeholder}
        className="input-base"
      />
      )}
    </label>
  );
}

function Select({
  label,
  value,
  setValue,
  children,
}: {
  label: string;
  value: string;
  setValue: (v: string) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <div className="text-xs font-medium mb-1">{label}</div>
      <SelectField value={value} onChange={(e) => setValue(e.target.value)} className="w-full" aria-label={label}>
        {children}
      </SelectField>
    </label>
  );
}

function DateField({ label, value, setValue }: { label: string; value: string; setValue: (v: string) => void }) {
  return (
    <div className="block">
      <div className="text-xs font-medium mb-1">{label}</div>
      <DatePicker value={value} onChange={setValue} className="w-full" ariaLabel={label} />
    </div>
  );
}

const COVER_LINE_COLUMNS = [
  { key: "memberName", label: "Member name" },
  { key: "cover", label: "Cover" },
  { key: "sumInsured", label: "Sum insured", width: "w-32" },
  { key: "cb", label: "CB", width: "w-20" },
  { key: "cbAmount", label: "CB amount", width: "w-28" },
  { key: "limit", label: "Limit / notes" },
];

/**
 * Total of the premium rows' amounts, or null when no row has a number yet. A
 * row the policy itself labels as the total or gross premium is left out, so
 * it is not counted twice.
 */
function premiumRowsTotal(rows: unknown): number | null {
  if (!Array.isArray(rows)) return null;
  let total = 0;
  let any = false;
  for (const r of rows as Record<string, any>[]) {
    const desc = String(r?.description?.value ?? r?.description ?? "");
    if (/\b(total|gross)\b/i.test(desc)) continue;
    const raw = r?.amount;
    const n = parseFloat(String(raw && typeof raw === "object" ? raw.value ?? "" : raw ?? "").replace(/[₹,\s]/g, ""));
    if (Number.isFinite(n)) {
      total += n;
      any = true;
    }
  }
  return any ? Math.round(total * 100) / 100 : null;
}

/** Generic editable table bound to a details[] array — add / edit / remove rows.
 *  Auto-fill populates the same array, so a scanned PDF lands straight here. */
function TableEditor({
  columns,
  rows,
  onChange,
  headerRight,
  onAdd,
  addLabel = "Add row",
}: {
  columns: {
    key: string;
    label: string;
    width?: string;
    type?: "text" | "textarea";
    /** Draws the cell itself, instead of a text box. */
    render?: (row: Record<string, any>, index: number) => React.ReactNode;
  }[];
  rows: Record<string, any>[];
  onChange: (rows: Record<string, any>[]) => void;
  headerRight?: React.ReactNode;
  /** Replaces "add a blank row". */
  onAdd?: () => void;
  addLabel?: string;
}) {
  const update = (i: number, key: string, val: string) =>
    onChange(rows.map((r, idx) => (idx === i ? { ...r, [key]: val } : r)));
  // Cells can hold a plain string or (defensively) an extracted {value} object.
  const cell = (v: any): string => (v == null ? "" : typeof v === "object" ? String(v.value ?? "") : String(v));
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-2xs uppercase tracking-wide text-muted-foreground border-b">
              {columns.map((c) => (
                <th key={c.key} className="px-2 py-1.5 font-medium">{c.label}</th>
              ))}
              <th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={columns.length + 1} className="px-2 py-3 text-xs text-muted-foreground">
                  No rows yet — add one, or upload a policy PDF to auto-fill.
                </td>
              </tr>
            )}
            {rows.map((r, i) => (
              <tr key={i} className="border-b last:border-0 align-top">
                {columns.map((c) => (
                  <td key={c.key} className={`px-1 py-1 ${c.width ?? ""}`}>
                    {c.render ? (
                      c.render(r, i)
                    ) : c.type === "textarea" ? (
                      <textarea
                        value={cell(r[c.key])}
                        onChange={(e) => update(i, c.key, e.target.value)}
                        rows={1}
                        className="input-base text-xs py-1 resize-none overflow-y-auto scrollbar-none leading-snug min-h-[2rem] max-h-16"
                      />
                    ) : (
                      <input
                        value={cell(r[c.key])}
                        onChange={(e) => update(i, c.key, e.target.value)}
                        className="input-base text-xs py-1"
                      />
                    )}
                  </td>
                ))}
                <td className="px-1 py-1">
                  <button
                    type="button"
                    onClick={() => onChange(rows.filter((_, idx) => idx !== i))}
                    className="text-muted-foreground hover:text-rose-600 p-1"
                    aria-label="Remove row"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => (onAdd ? onAdd() : onChange([...rows, {}]))} className="btn-ghost text-xs inline-flex items-center gap-1">
          <Plus className="size-3.5" /> {addLabel}
        </button>
        {headerRight}
      </div>
    </div>
  );
}
