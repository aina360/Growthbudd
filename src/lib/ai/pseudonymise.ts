/**
 * Keep client identifiers out of what the AI provider sees (DPDP: share only
 * what the purpose needs; the NDA's clause 4.7). Before a prompt leaves the
 * CRM each identifier becomes a placeholder — [PAN_1], [NAME_2], [FOLIO_1] —
 * and the same value always gets the same placeholder, so the model can still
 * reason about "the client [NAME_2] with folio [FOLIO_1]". Placeholders in the
 * answer are put back, so a draft or a filter built by the model carries the
 * real values.
 *
 * Two ways a value is recognised:
 *
 *  1. By its SHAPE, anywhere in the text: PAN, Aadhaar, Indian mobile, email,
 *     and a folio or bank account number written after its label
 *     ("folio 12345678/90", "A/c no. 001234567890"). A bare number is never
 *     taken for an account — it could be an amount.
 *  2. Because the CRM KNOWS it: a caller registers the values it read from the
 *     record (`register`, or `registerFields` over a row / tool result: a
 *     client's name, nominee, guardian, address lines, folio, bank account).
 *     Every occurrence of a registered value is replaced, longest first.
 *
 * Applied in lib/ai/provider.ts to every call and in the assistant's tool loop
 * (lib/ai/assistant/runner.ts). What a person TYPES into an AI request is
 * covered only by (1): a name typed in a question goes as typed.
 */

export type MaskKind = "PAN" | "AADHAAR" | "EMAIL" | "PHONE" | "NAME" | "ADDRESS" | "FOLIO" | "BANK";

const KINDS: MaskKind[] = ["PAN", "AADHAAR", "EMAIL", "PHONE", "NAME", "ADDRESS", "FOLIO", "BANK"];
const TOKEN_RE = new RegExp(`\\[(?:${KINDS.join("|")})_\\d+\\]`, "g");

/** `value` is the whole match unless `group` names the capture that is the identifier. */
const RULES: Array<{ kind: MaskKind; re: RegExp; group?: number }> = [
  // PAN: five letters, four digits, a letter.
  { kind: "PAN", re: /\b[A-Z]{3}[ABCFGHLJPTK][A-Z]\d{4}[A-Z]\b/g },
  // Aadhaar: 12 digits, optionally grouped 4-4-4, not starting with 0 or 1.
  { kind: "AADHAAR", re: /\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/g },
  // Email.
  { kind: "EMAIL", re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  // Indian mobile: optional +91 / 91 / 0, then 10 digits starting 6-9.
  { kind: "PHONE", re: /(?<![\d+])(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g },
  // A folio number after its label: "folio 12345678/90", "Folio No: 1234567".
  {
    kind: "FOLIO",
    re: /(\bfolio(?:\s*(?:no|number|num|#)\.?)?\s*[:#-]?\s*)([A-Z0-9][A-Z0-9/-]{3,24})/gi,
    group: 2,
  },
  // A bank account number after its label: "A/c 0012345678", "account no. 1234…".
  {
    kind: "BANK",
    re: /(\b(?:a\/c|acc(?:oun)?t|acct|bank\s+account)(?:\s*(?:no|number|num|#)\.?)?\s*[:#-]?\s*)(\d[\d\s-]{7,22}\d)/gi,
    group: 2,
  },
];

export type Pseudonymiser = {
  /** Replace identifiers in a piece of text. */
  hide: (text: string) => string;
  /** Put the real values back. */
  reveal: (text: string) => string;
  /** Mask this exact value wherever it appears (a value the CRM read from a record). */
  register: (kind: MaskKind, value: unknown) => void;
  /** How many distinct values were hidden or registered. */
  count: () => number;
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Values too short or too generic to mask without masking ordinary words. */
function maskable(kind: MaskKind, raw: string): boolean {
  const v = raw.trim();
  if (v.length < 3) return false;
  if (/^[—–\-_.\s]*$/.test(v)) return false;
  if (/^(n\/?a|nil|none|null|unknown|self|—\s*unassigned\s*—)$/i.test(v)) return false;
  if ((kind === "FOLIO" || kind === "BANK") && !/\d/.test(v)) return false;
  return true;
}

export function createPseudonymiser(): Pseudonymiser {
  const toToken = new Map<string, string>();
  const toValue = new Map<string, string>();
  const n: Record<string, number> = {};
  // Registered literal values, kept longest first so "Ravi Shah HUF" wins over "Ravi Shah".
  const literals: Array<{ value: string; token: string }> = [];
  let literalRe: RegExp | null = null;

  const tokenFor = (kind: MaskKind, value: string) => {
    const key = `${kind}:${value}`;
    let token = toToken.get(key);
    if (!token) {
      n[kind] = (n[kind] ?? 0) + 1;
      token = `[${kind}_${n[kind]}]`;
      toToken.set(key, token);
      toValue.set(token, value);
    }
    return token;
  };

  const register = (kind: MaskKind, value: unknown) => {
    if (typeof value !== "string" && typeof value !== "number") return;
    const v = String(value).trim();
    if (!maskable(kind, v)) return;
    if (literals.some((l) => l.value === v)) return;
    literals.push({ value: v, token: tokenFor(kind, v) });
    literals.sort((a, b) => b.value.length - a.value.length);
    // Not inside a longer word or number: "Ravi" must not hit "Ravindra".
    literalRe = new RegExp(`(?<![\\p{L}\\p{N}])(?:${literals.map((l) => escapeRe(l.value)).join("|")})(?![\\p{L}\\p{N}])`, "gu");
  };

  const hide = (text: string) => {
    let out = text;
    if (literalRe) {
      const byValue = new Map(literals.map((l) => [l.value, l.token]));
      out = out.replace(literalRe, (m) => byValue.get(m) ?? m);
    }
    for (const { kind, re, group } of RULES) {
      out = out.replace(re, (...args) => {
        const m = args[0] as string;
        if (group == null) return tokenFor(kind, m);
        const prefix = args[1] as string;
        const value = args[group] as string;
        // A number already turned into a placeholder, or a label with no digits.
        if (value.startsWith("[") || !/\d/.test(value)) return m;
        return prefix + tokenFor(kind, value);
      });
    }
    return out;
  };

  const reveal = (text: string) => (toValue.size ? text.replace(TOKEN_RE, (t) => toValue.get(t) ?? t) : text);

  return { hide, reveal, register, count: () => toValue.size };
}

/** Which keys of a record hold a client identifier, and of which kind. Normalised: lower case, no _ or -. */
const FIELD_KINDS: Record<string, MaskKind> = {
  name: "NAME",
  fullname: "NAME",
  firstname: "NAME",
  lastname: "NAME",
  middlename: "NAME",
  client: "NAME",
  clientname: "NAME",
  investor: "NAME",
  investorname: "NAME",
  leadname: "NAME",
  holdername: "NAME",
  nominee: "NAME",
  nomineename: "NAME",
  guardian: "NAME",
  guardianname: "NAME",
  jointholder: "NAME",
  jointholdername: "NAME",
  karta: "NAME",
  kartaname: "NAME",
  withname: "NAME",
  policyholder: "NAME",
  proposer: "NAME",
  lifeassured: "NAME",
  address: "ADDRESS",
  addressline1: "ADDRESS",
  addressline2: "ADDRESS",
  addressline3: "ADDRESS",
  line1: "ADDRESS",
  line2: "ADDRESS",
  line3: "ADDRESS",
  street: "ADDRESS",
  folio: "FOLIO",
  foliono: "FOLIO",
  folionumber: "FOLIO",
  accountno: "BANK",
  accountnumber: "BANK",
  bankaccount: "BANK",
  bankaccountno: "BANK",
  bankaccountnumber: "BANK",
  pan: "PAN",
  mobile: "PHONE",
  phone: "PHONE",
  email: "EMAIL",
};

/**
 * Register every client identifier found in a record, a list of records or a
 * tool result (any depth). Keys only — a key the table does not name is left
 * as it is, so scheme names, insurers and staff names ("rm", "assignee") stay
 * readable. An address object registers its street lines; city, state and
 * pincode are not a person's address on their own and stay.
 */
export function registerFields(value: unknown, ps: Pseudonymiser, depth = 0): void {
  if (depth > 8 || value == null) return;
  if (Array.isArray(value)) {
    for (const v of value) registerFields(v, ps, depth + 1);
    return;
  }
  if (typeof value !== "object") return;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    // A dotted path ("investor.first_name", from a workflow's context) is read by its last part.
    const kind = FIELD_KINDS[k.slice(k.lastIndexOf(".") + 1).toLowerCase().replace(/[_\-\s]/g, "")];
    if (kind && (typeof v === "string" || typeof v === "number")) ps.register(kind, v);
    else if (kind === "ADDRESS" && v && typeof v === "object") registerFields(v, ps, depth + 1);
    else if (kind === "NAME" && Array.isArray(v)) for (const x of v) ps.register("NAME", x);
    else if (v && typeof v === "object") registerFields(v, ps, depth + 1);
  }
}

type Block = { type?: string; text?: string; [k: string]: unknown };
type Message = { role: string; content: string | Block[] };

/** Hide identifiers in the system prompt and every text part of every message. */
export function hideInRequest<P extends { system?: string; messages: Message[] }>(p: P, ps: Pseudonymiser): P {
  return {
    ...p,
    system: p.system != null ? ps.hide(p.system) : p.system,
    messages: p.messages.map((m) => ({
      ...m,
      content: typeof m.content === "string" ? ps.hide(m.content) : m.content.map((b) => hideBlock(b, ps)),
    })),
  };
}

function hideBlock(b: Block, ps: Pseudonymiser): Block {
  if (b.type === "text" && typeof b.text === "string") return { ...b, text: ps.hide(b.text) };
  // The assistant's tool loop: what a tool returned, and what the model asked a tool for.
  if (b.type === "tool_result") {
    const c = b.content as unknown;
    if (typeof c === "string") return { ...b, content: ps.hide(c) };
    if (Array.isArray(c)) return { ...b, content: c.map((x) => hideBlock(x as Block, ps)) };
  }
  if (b.type === "tool_use" && b.input != null) return { ...b, input: JSON.parse(ps.hide(JSON.stringify(b.input))) };
  return b;
}

/** Put real values back into the text parts of a provider response (and a tool call's input). */
export function revealInResponse<R extends { content?: Block[] }>(r: R, ps: Pseudonymiser): R {
  if (!ps.count() || !Array.isArray(r.content)) return r;
  return {
    ...r,
    content: r.content.map((b) => {
      if (b.type === "text" && typeof b.text === "string") return { ...b, text: ps.reveal(b.text) };
      if (b.type === "tool_use" && b.input != null) return { ...b, input: revealDeep(b.input, ps) };
      return b;
    }),
  };
}

function revealDeep(v: unknown, ps: Pseudonymiser): unknown {
  if (typeof v === "string") return ps.reveal(v);
  if (Array.isArray(v)) return v.map((x) => revealDeep(x, ps));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, revealDeep(x, ps)]));
  return v;
}

const HONORIFICS = new Set(["mr", "mrs", "ms", "miss", "dr", "shri", "smt", "kum", "master", "late", "huf", "the", "and"]);

/**
 * Register a client's name: the whole name, then each word of it (so "Dear
 * Ravi" in a note is masked too), honorifics aside. Use it for the ONE client
 * a request is about; for lists of rows use `registerFields`, which masks
 * whole names only, so a common surname does not blank out other text.
 */
export function registerName(ps: Pseudonymiser, name: unknown): void {
  if (typeof name !== "string") return;
  const full = name.trim().replace(/\s+/g, " ");
  if (!full) return;
  ps.register("NAME", full);
  for (const w of full.split(" ")) {
    const word = w.replace(/[.,]/g, "");
    if (word.length >= 3 && !HONORIFICS.has(word.toLowerCase())) ps.register("NAME", word);
  }
}
