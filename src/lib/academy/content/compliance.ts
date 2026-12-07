import type { Track } from "../types";

/** Track — Compliance: DDQ, nominations, complaints, privacy, breaches, messaging, audit log, registrations. */
export const COMPLIANCE: Track = {
  key: "compliance",
  title: "Compliance",
  audience: "Compliance officers",
  roles: ["compliance"],
  summary: "Staying audit-ready every day: DDQ, nominations, complaints, privacy, breaches and registrations.",
  icon: "ShieldCheck",
  lessons: [
    {
      slug: "ddq-readiness",
      title: "Compliance and DDQ readiness",
      minutes: 3,
      video: { version: 1, seconds: 61 },
      hook: "The firm's audit score, and what is about to expire.",
      what:
        "**Compliance & DDQ readiness** (Ctrl + K → DDQ) scores the firm out of 100 across eight parts — NISM validity, ARN renewal, KYD documents, the complaint register, empanelment documents, SOP sign-off, the audit trail and the consent ledger. **Expiry watch** lists every certificate and registration with the days left. **AMFI DDQ audit checklist** maps each audit point to its proof in the CRM.",
      why: [
        "The AMFI due-diligence audit asks for proof, not promises — the checklist shows where each proof lives.",
        "An expired NISM or ARN stops the person or the firm from earning.",
        "A score that is recalculated each month shows which part is slipping.",
      ],
      example: {
        title: "Before the audit",
        body: [
          "Meera sees SOP sign-off at 68. She opens the checklist, finds the SOP point and gets the two pending sign-offs done that week.",
        ],
      },
      scenarios: [
        { situation: "A NISM certificate expires in under 60 days.", action: "Book the person's renewal exam now." },
        { situation: "A part of the score drops.", action: "Open the checklist for that part and fix the record behind it." },
      ],
      steps: [
        "Press **Ctrl + K**, type **DDQ** and open **Compliance & DDQ readiness**.",
        "Read the score; press **Recalculate score** after data changes.",
        "Check **Expiry watch**, then open the **AMFI DDQ audit checklist**.",
      ],
      tip: "In the first week of every month recalculate the score, and start the renewal of anything expiring within 60 days.",
      mistakes: [
        { mistake: "Opening the checklist only the week before the audit.", cost: "Missing proof cannot be created in a week." },
      ],
      openIn: { href: "/dashboard/compliance", label: "Open DDQ readiness" },
      terms: [
        { term: "DDQ", meaning: "AMFI's due-diligence questionnaire — the audit of a distributor's processes." },
        { term: "NISM", meaning: "The certification every person who sells mutual funds must hold and renew." },
        { term: "KYD", meaning: "Know Your Distributor — AMFI's identity check of the distributor." },
      ],
      quiz: [
        { q: "How do you open DDQ readiness?", options: ["Ctrl + K → DDQ", "Settings → Billing", "Leads board", "My pay"], answer: 0, why: "It is a palette page: Ctrl + K and type DDQ." },
        { q: "Where do upcoming expiries show?", options: ["Expiry watch", "Lead funnel", "SIP book", "Trash"], answer: 0, why: "Expiry watch lists each certificate with the days left." },
        { q: "When should you start a renewal?", options: ["Within 60 days of expiry", "After it expires", "Only when an auditor asks", "Never"], answer: 0, why: "Renewals take time; a lapse stops earnings." },
      ],
    },
    {
      slug: "nomination-documents",
      title: "Nomination and client documents",
      minutes: 3,
      video: { version: 1, seconds: 50 },
      hook: "Find every client without a nominee, and keep the papers in one place.",
      what:
        "**Insights → Reports → Nomination tracker** shows nomination coverage and the clients with no nominee, largest first; **Add nominee** opens the client's record. **Compliance → Documents** holds KYC, nomination forms and agreements — **Upload document** adds one.",
      why: [
        "SEBI requires every individual folio to have a nominee or a recorded opt-out.",
        "A family without a nominee faces a long transmission process.",
        "Documents in the CRM are proof during an audit; documents in an inbox are not.",
      ],
      example: {
        title: "Monthly nominee drive",
        body: [
          "Meera exports the five clients without a nominee and sends each RM their list. Two weeks later coverage is up from 75% to 90%.",
        ],
      },
      scenarios: [
        { situation: "A client does not want a nominee.", action: "Record their signed opt-out — it counts as compliant." },
        { situation: "The client is a company, HUF or minor.", action: "They cannot nominate; they do not appear as a gap." },
      ],
      steps: [
        "Open **Insights → Reports**, search **Nomination** and open the tracker.",
        "Send each RM their clients without a nominee.",
        "Keep forms in **Compliance → Documents** with **Upload document**.",
      ],
      tip: "Only individual clients nominate. If one does not want a nominee, always record their signed opt-out.",
      mistakes: [
        { mistake: "Treating an opt-out as a gap.", cost: "RMs chase clients who have already decided." },
      ],
      openIn: { href: "/dashboard/reports/nomination-tracker", label: "Open Nomination tracker" },
      terms: [
        { term: "Nominee", meaning: "The person who receives the investment if the holder dies." },
        { term: "Opt-out", meaning: "The holder's signed declaration that they choose not to nominate." },
      ],
      quiz: [
        { q: "Who must have a nominee or an opt-out?", options: ["Individual clients", "Companies", "HUFs", "Trusts"], answer: 0, why: "Only individuals nominate." },
        { q: "Where is the Nomination tracker?", options: ["Insights → Reports", "Settings", "Leads", "Payroll"], answer: 0, why: "Search Nomination in Reports." },
        { q: "Where do signed forms belong?", options: ["Compliance → Documents", "Your email", "A desktop folder", "WhatsApp"], answer: 0, why: "Documents in the CRM are audit proof." },
      ],
    },
    {
      slug: "complaints",
      title: "Complaints and the SEBI register",
      minutes: 3,
      video: { version: 1, seconds: 48 },
      hook: "Every complaint logged the same day, closed within 21 days.",
      what:
        "A complaint is a **Service Request** of type complaint (**Work → Service Requests**). Its page has the **SEBI complaint register** card — category, source and the 21-day due date — and **Resolution notes**, then **Resolve**. The firm's public **complaint form for your website** is under Service Requests → More. Insights → Reports has the complaint register reports (open, resolved, TAT, category).",
      why: [
        "SEBI expects every complaint recorded and resolved within 21 days.",
        "The register is the proof the DDQ asks for.",
        "A complaint can be about the RM, so website complaints go to compliance, not the RM.",
      ],
      example: {
        title: "A SIP debit not showing",
        body: [
          "Aarav complains his SIP debit is not in his portfolio. Meera opens the ticket, Operations confirms the units, and she resolves it in four days with the note.",
        ],
      },
      scenarios: [
        { situation: "A client complains on the phone.", action: "Log it the same day as a complaint — a call is still a complaint." },
        { situation: "A complaint arrives through SCORES.", action: "Set the source to SCORES and keep its reference number." },
      ],
      steps: [
        "Open **Work → Service Requests** and the complaint.",
        "Check the **SEBI complaint register** card and its due date.",
        "Write **Resolution notes**, then press **Resolve**.",
      ],
      tip: "Log every complaint the same day, even one made on the phone. The website complaint form link is in Service Requests → More.",
      mistakes: [
        { mistake: "Resolving without a note.", cost: "The register shows a closed complaint with no proof of what was done." },
      ],
      openIn: { href: "/dashboard/service-requests", label: "Open Service Requests" },
      terms: [
        { term: "SCORES", meaning: "SEBI's online complaint system." },
        { term: "TAT", meaning: "Turnaround time — the days from complaint to resolution." },
      ],
      quiz: [
        { q: "Within how many days should a complaint be resolved?", options: ["21", "90", "365", "7 years"], answer: 0, why: "The SEBI register runs a 21-day clock." },
        { q: "A client complains on the phone. What do you do?", options: ["Log it the same day", "Wait for an email", "Ignore it", "Tell the RM only"], answer: 0, why: "A complaint is a complaint whatever the channel." },
        { q: "What must be written before Resolve?", options: ["Resolution notes", "A new lead", "A target", "A payslip"], answer: 0, why: "The note is the register's proof." },
      ],
    },
    {
      slug: "privacy-requests",
      title: "Privacy requests",
      minutes: 3,
      video: { version: 1, seconds: 45 },
      hook: "When a client asks to see, correct or erase their data.",
      what:
        "**Privacy requests** (Ctrl + K → Privacy) is the register of what clients ask under the DPDP Act: access, correction, erasure, withdrawing consent. Each request runs three steps — **Check who is asking** (Identity checked), **Act on it** (Data summary), **Close the request** (Mark answered, or Refuse with reason) — with the answer-by date counted down.",
      why: [
        "The DPDP Act gives every client the right to these requests, with a deadline.",
        "Sending data to the wrong person is itself a breach.",
        "The register proves each request was answered on time.",
      ],
      example: {
        title: "A request to see her data",
        body: [
          "Lakshmi emails asking what the firm holds about her. Meera confirms it is her registered email, sends the data summary and marks it answered in three days.",
        ],
      },
      scenarios: [
        { situation: "The request comes from an email not on record.", action: "Verify identity before sharing anything." },
        { situation: "Erasure is asked but records must be kept by law.", action: "Refuse with reason, citing the retention rule." },
      ],
      steps: [
        "Press **Ctrl + K**, type **Privacy** and open the request.",
        "Check identity and tick **Identity checked**.",
        "Send the **Data summary**, then **Mark answered**.",
      ],
      tip: "Answer within 90 days, but aim for a week. Never send data before the identity is checked.",
      mistakes: [
        { mistake: "Sending data before checking identity.", cost: "The reply becomes a data breach." },
      ],
      openIn: { href: "/dashboard/privacy-requests", label: "Open Privacy requests" },
      terms: [
        { term: "DPDP Act", meaning: "India's Digital Personal Data Protection Act, 2023." },
        { term: "Erasure", meaning: "Deleting a person's data, except what a law requires the firm to keep." },
      ],
      quiz: [
        { q: "What comes first on a privacy request?", options: ["Check who is asking", "Send the data", "Delete the client", "Close it"], answer: 0, why: "Identity before data." },
        { q: "How do you open Privacy requests?", options: ["Ctrl + K → Privacy", "Leads", "Dashboard filters", "Payroll"], answer: 0, why: "It is a palette page." },
        { q: "A law requires a record to be kept. Erasure is asked. You…", options: ["Refuse with reason", "Delete it anyway", "Ignore the request", "Ask the RM to call"], answer: 0, why: "Retention law overrides erasure, and the reason is recorded." },
      ],
    },
    {
      slug: "data-breaches",
      title: "Logging a data breach",
      minutes: 2,
      video: { version: 1, seconds: 38 },
      hook: "If client data is lost or leaked, the clock starts at once.",
      what:
        "**Data breaches** (Ctrl + K → Breach) is the breach register. **Log a breach** records what happened (**Short title**), when the firm **Became aware**, what data and which clients — then **Log breach**. The page then tracks the report to the Data Protection Board and the notices to affected clients.",
      why: [
        "The DPDP rules require the Board and affected people to be told within 72 hours.",
        "A breach not recorded looks like a breach hidden.",
        "The register shows what was done and when.",
      ],
      example: {
        title: "A lost laptop",
        body: [
          "An RM's laptop with a client list is stolen. Meera logs it within the hour, the laptop is wiped remotely, and the Board report goes the next morning.",
        ],
      },
      scenarios: [
        { situation: "An email with client data went to the wrong person.", action: "Log it, ask the recipient to delete it, and assess who is affected." },
        { situation: "You are not sure it is a breach.", action: "Log it anyway; record the assessment." },
      ],
      steps: [
        "Press **Ctrl + K**, type **Breach** and open **Data breaches**.",
        "Press **Log a breach**; fill **Short title** and **Became aware**.",
        "Complete the details and press **Log breach**.",
      ],
      tip: "As soon as a breach is known, report it to the Data Protection Board within 72 hours and tell the clients whose data was affected.",
      mistakes: [
        { mistake: "Waiting to be sure before logging.", cost: "The 72 hours run from awareness, not from certainty." },
      ],
      openIn: { href: "/dashboard/data-breaches", label: "Open Data breaches" },
      terms: [
        { term: "Data breach", meaning: "Any loss, leak or unauthorised access to personal data." },
        { term: "Data Protection Board", meaning: "The authority under the DPDP Act that breaches are reported to." },
      ],
      quiz: [
        { q: "Within how many hours must a breach be reported?", options: ["72", "24 days", "90 days", "Never"], answer: 0, why: "The clock runs from when the firm became aware." },
        { q: "Who else must be told?", options: ["Affected clients", "Nobody", "Only the RM", "The AMC"], answer: 0, why: "People whose data was affected are informed." },
        { q: "Not sure it is a breach — log it?", options: ["Yes, and record the assessment", "No, wait", "Only if a client complains", "Only on Fridays"], answer: 0, why: "Logging early protects the firm." },
      ],
    },
    {
      slug: "consent-messaging",
      title: "Approving marketing messages",
      minutes: 3,
      video: { version: 1, seconds: 51 },
      hook: "No marketing message reaches a client without compliance.",
      what:
        "A marketing template submitted by the team waits in **Message Templates** (Ctrl + K → Templates) under **Pending**. Its **Compliance Review Panel** shows the body and the automatic compliance findings; **Approve internally** releases it, **Reject template** sends it back with a reason. Every send then checks consent: an opt-out always blocks, marketing needs recorded consent, a service message goes unless the client opted out.",
      why: [
        "SEBI and AMFI rules forbid return guarantees and misleading claims.",
        "Messages without consent are a privacy and spam risk.",
        "The approval is recorded against the template version.",
      ],
      example: {
        title: "A Diwali note",
        body: [
          "Marketing submits a Diwali market note. Meera finds 'safe returns' in the text, rejects it with that reason, and approves the corrected version the same day.",
        ],
      },
      scenarios: [
        { situation: "The text promises returns.", action: "Reject template with the reason." },
        { situation: "A client opted out of WhatsApp.", action: "Nothing — the pipeline blocks every message to them on that channel." },
      ],
      steps: [
        "Press **Ctrl + K**, type **Templates**, open **Message Templates**.",
        "Click **Pending** and open the template.",
        "Read the review panel; **Approve internally** or **Reject template**.",
      ],
      tip: "Marketing messages go only to clients who gave consent; anyone who opted out gets no message.",
      mistakes: [
        { mistake: "Approving without reading the findings.", cost: "A misleading claim goes to every client at once." },
      ],
      openIn: { href: "/dashboard/templates", label: "Open Message Templates" },
      terms: [
        { term: "Consent", meaning: "The client's recorded permission to receive a kind of message." },
        { term: "Opt-out", meaning: "The client's instruction to stop messages; it always wins." },
      ],
      quiz: [
        { q: "Which messages need recorded consent?", options: ["Marketing", "None", "Only SMS", "Only emails to RMs"], answer: 0, why: "Service messages go unless the client opted out; marketing needs consent." },
        { q: "The text says 'guaranteed returns'. You…", options: ["Reject template", "Approve it", "Send it yourself", "Ignore it"], answer: 0, why: "Return guarantees are not allowed." },
        { q: "Where do templates waiting for you show?", options: ["Message Templates → Pending", "Audit log", "Leads", "SIP book"], answer: 0, why: "Submitted templates wait under Pending." },
      ],
    },
    {
      slug: "audit-log",
      title: "The audit log",
      minutes: 2,
      video: { version: 1, seconds: 44 },
      hook: "Who did what, and when — including who opened client data.",
      what:
        "**Audit log** (Ctrl + K → Audit) records every change and every view of client personal data. The tiles show **Total events** and **PII access events**; filter by actor, user, period, an action, or **PII only**, then **Apply**. **Export CSV** gives the auditor the file. Records are kept for seven years.",
      why: [
        "An auditor's first question is who changed a record.",
        "PII access shows whether someone is browsing clients without a reason.",
        "The log cannot be edited, so it is trusted evidence.",
      ],
      example: {
        title: "An unusual pattern",
        body: [
          "Meera filters PII only for the week and sees one user opened 60 clients outside their book. She speaks to them and their manager the same day.",
        ],
      },
      scenarios: [
        { situation: "A client's bank details changed and nobody remembers why.", action: "Search the action in the audit log to see who and when." },
        { situation: "The auditor asks for a year's log.", action: "Set the period and Export CSV." },
      ],
      steps: [
        "Press **Ctrl + K**, type **Audit** and open **Audit log**.",
        "Tick **PII only** (or set other filters) and press **Apply**.",
        "Use **Export CSV** for the auditor.",
      ],
      tip: "Check PII access every week; if someone opens many clients without a reason, talk to them the same day.",
      mistakes: [
        { mistake: "Opening the log only after a complaint.", cost: "A pattern that started months ago is found late." },
      ],
      openIn: { href: "/dashboard/audit-log", label: "Open Audit log" },
      terms: [
        { term: "PII", meaning: "Personally identifiable information — name, PAN, phone, bank details and the like." },
        { term: "Actor", meaning: "Who made the change: a user, the system, a workflow or a webhook." },
      ],
      quiz: [
        { q: "What does PII only show?", options: ["Views of client personal data", "Only errors", "Only logins", "Only reports"], answer: 0, why: "It filters to personal-data access." },
        { q: "How does the auditor get the log?", options: ["Export CSV", "A screenshot", "Email the RM", "Print the dashboard"], answer: 0, why: "The export carries every filtered row." },
        { q: "How often should PII access be checked?", options: ["Every week", "Once a year", "Never", "Only at audit"], answer: 0, why: "Patterns are caught early." },
      ],
    },
    {
      slug: "registrations",
      title: "Registrations and sub-distributors",
      minutes: 3,
      video: { version: 1, seconds: 56 },
      hook: "The firm's licences and its sub-brokers, never allowed to lapse.",
      what:
        "**Legal registrations** (Ctrl + K → Legal) holds the firm's ARN, GST, shop licence and other registrations with number, expiry and renewal cycle; **Expiring** counts those within 60 days. **Add registration** adds one with its certificate. **Sub-distributors** (Ctrl + K → Sub-dist) holds each sub-broker's ARN, EUIN and agreement.",
      why: [
        "A lapsed ARN stops commission for the period it lapsed.",
        "Sub-broker documents are a DDQ requirement.",
        "One register replaces renewal dates kept in someone's diary.",
      ],
      example: {
        title: "ARN due in 38 days",
        body: [
          "The register shows the ARN expiring in 38 days. Meera starts the renewal that week; the new certificate is uploaded before the old one expires.",
        ],
      },
      scenarios: [
        { situation: "A registration is renewed.", action: "Update the expiry and upload the new certificate." },
        { situation: "A new sub-broker joins.", action: "Add sub-distributor with ARN, EUIN and the signed agreement." },
      ],
      steps: [
        "Press **Ctrl + K**, type **Legal**, open **Legal registrations**.",
        "Check **Expiring**; add new ones with **Add registration**.",
        "Open **Sub-distributors** the same way and keep each one current.",
      ],
      tip: "Start the ARN renewal at least two months before expiry; commission for the period an ARN lapses is not paid.",
      mistakes: [
        { mistake: "Renewing without uploading the new certificate.", cost: "The register still shows the old expiry and the DDQ asks for proof." },
      ],
      openIn: { href: "/dashboard/legal-registrations", label: "Open Legal registrations" },
      terms: [
        { term: "ARN", meaning: "AMFI Registration Number — the distributor's licence code." },
        { term: "EUIN", meaning: "Employee Unique Identification Number for each person who advises." },
        { term: "Sub-distributor", meaning: "A sub-broker who places business through the firm's ARN." },
      ],
      quiz: [
        { q: "When should an ARN renewal start?", options: ["At least two months before expiry", "After expiry", "When the AMC writes", "Never"], answer: 0, why: "A lapse stops commission." },
        { q: "What does Expiring count?", options: ["Registrations due within 60 days", "Expired clients", "Lost leads", "Open tasks"], answer: 0, why: "It flags what to renew next." },
        { q: "Where are sub-brokers recorded?", options: ["Sub-distributors", "Leads", "Payroll", "Trash"], answer: 0, why: "With ARN, EUIN and agreement." },
      ],
    },
  ],
};
