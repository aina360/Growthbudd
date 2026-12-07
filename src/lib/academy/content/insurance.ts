import type { Track } from "../types";

/** Track — Insurance team: the dashboard, policies, renewals, claims and commission. */
export const INSURANCE: Track = {
  key: "insurance",
  title: "Insurance team",
  audience: "Insurance team",
  roles: ["insurance_team"],
  summary: "Policies, renewals, claims and commission — the insurance desk, day to day.",
  icon: "Shield",
  lessons: [
    {
      slug: "ins-dashboard",
      title: "The Insurance Team dashboard",
      minutes: 3,
      video: { version: 1, seconds: 51 },
      hook: "Where the insurance desk starts every morning.",
      what:
        "The **Insurance Team Dashboard** opens by default for the insurance team: **Insurance business** against target, **Today's priorities**, **Needs attention** and the **Renewal command centre**, then issuance, insurers, branches and the reviews.",
      why: [
        "Renewals and pending issuance are listed before any analysis.",
        "Every figure opens the policies behind it.",
        "New and renewal premium are kept apart, so growth is not confused with retention.",
      ],
      example: {
        title: "Monday morning",
        body: [
          "Kavita opens the dashboard: two renewals due this week and one claim waiting for the client's file. She calls both renewal clients before 11 am.",
        ],
      },
      scenarios: [
        { situation: "Overdue renewal shows a number.", action: "Call those clients first — they are inside their grace period." },
        { situation: "A policy is waiting on issuance past the threshold.", action: "Follow up with the insurer the same day." },
      ],
      steps: [
        "Open **Dashboard** — the Insurance Team Dashboard opens.",
        "Read **Insurance business**, then **Today's priorities** and **Needs attention**.",
        "Plan the week from the **Renewal command centre**.",
      ],
      tip: "Every morning look at overdue and this week's renewals first, and remind each client before the grace period ends.",
      mistakes: [
        { mistake: "Looking only at new premium.", cost: "Renewals lost quietly cost more than a month of new business." },
      ],
      openIn: { href: "/dashboard", label: "Open Dashboard" },
      terms: [
        { term: "New premium", meaning: "Premium on cover that started in the period." },
        { term: "Renewal premium", meaning: "Premium collected on cover that started earlier." },
        { term: "Grace period", meaning: "The days after the due date in which the premium can still be paid without a lapse." },
      ],
      quiz: [
        { q: "Which dashboard opens for the insurance team?", options: ["Insurance Team Dashboard", "Branch Head Dashboard", "Owner Dashboard", "Operations Dashboard"], answer: 0, why: "It is the insurance team's default." },
        { q: "What should you look at first each morning?", options: ["Overdue and this week's renewals", "Last year's premium", "Settings", "Reports catalogue"], answer: 0, why: "A missed renewal is a lapsed policy." },
        { q: "Where do upcoming renewals show?", options: ["Renewal command centre", "Lead funnel", "FY scorecard", "Audit log"], answer: 0, why: "It lists policies by when their renewal falls due." },
      ],
    },
    {
      slug: "policies",
      title: "Policies and the policy register",
      minutes: 3,
      video: { version: 1, seconds: 52 },
      hook: "Every client's cover, in one register.",
      what:
        "**Planning Tools → Life Insurance** (and **General Insurance**) is the policy register; its tabs — **Policies**, **Renewals**, **Claims**, **Protection gap**, **Commission** — hold the rest of the insurance desk. (A firm that turns on the Insurance sidebar folder finds the same pages there.) Search by policy number, plan, insurer or client; a policy's page shows the **Schedule** (premium, due date, sum assured) and the **Nominee**. **New life policy** adds one.",
      why: [
        "One register means a client's cover is never in a personal notebook.",
        "The next due date drives renewal reminders.",
        "Sum assured and type drive the protection-gap check for the family.",
      ],
      example: {
        title: "A client calls about their policy",
        body: [
          "Hardik asks when his term premium is due. Kavita searches HDFC, opens the policy and answers in ten seconds: ₹18,500 on 20 December.",
        ],
      },
      scenarios: [
        { situation: "A client bought a policy through the firm.", action: "Add it with New life policy the same day, with nominee and due date." },
        { situation: "A client asks about their cover.", action: "Search the register and open the policy." },
      ],
      steps: [
        "Open **Planning Tools → Life Insurance** from the sidebar.",
        "Search by policy number, plan, insurer or client and open the policy.",
        "To add one, use **New life policy**.",
      ],
      tip: "When adding a policy, always fill the nominee, the next due date and the sum assured: renewal reminders and gap checks run on them.",
      mistakes: [
        { mistake: "Saving a policy without the next due date.", cost: "No renewal reminder ever reaches the team, and the policy can lapse." },
      ],
      openIn: { href: "/dashboard/insurance/life", label: "Open Life Insurance" },
      terms: [
        { term: "Sum assured", meaning: "The amount the policy pays on a claim." },
        { term: "Nominee", meaning: "The person who receives the claim money." },
        { term: "Policy register", meaning: "The list of every policy the firm has placed." },
      ],
      quiz: [
        { q: "Where is the life policy register?", options: ["Planning Tools → Life Insurance", "Business → SIP Book", "Settings", "Work → Tasks"], answer: 0, why: "Life policies are under Planning Tools → Life Insurance." },
        { q: "Which field drives renewal reminders?", options: ["Next due date", "Plan name", "Remarks", "Insurer logo"], answer: 0, why: "Reminders are built from the next premium due date." },
        { q: "How do you add a new life policy?", options: ["New life policy", "Import a SIP file", "Add a lead", "Email the insurer"], answer: 0, why: "New life policy opens the form." },
      ],
    },
    {
      slug: "renewals",
      title: "Renewals",
      minutes: 3,
      video: { version: 1, seconds: 49 },
      hook: "No policy lapses because nobody called.",
      what:
        "The **Renewals** tab (Planning Tools → Life Insurance → Renewals) lists every in-force policy by when its premium falls due: **Overdue (in grace)**, **Due this week**, **Due in 30 days** and **Lapsing (past grace)**. **Mark renewed** records the payment and moves the next due date forward.",
      why: [
        "A renewal is the cheapest business the firm will ever win.",
        "The tabs put the most urgent clients first.",
        "Mark renewed keeps the register and the next reminder right.",
      ],
      example: {
        title: "Due this week",
        body: [
          "Two premiums are due this week. Kavita sends both clients a WhatsApp reminder; when Manish pays his LIC premium she clicks Mark renewed and the next due date moves to next December.",
        ],
      },
      scenarios: [
        { situation: "A policy is in Overdue (in grace).", action: "Call the client today — the grace period is running out." },
        { situation: "The client has paid.", action: "Click Mark renewed so the next due date moves on." },
      ],
      steps: [
        "Open **Planning Tools → Life Insurance** and choose the **Renewals** tab.",
        "Choose **Due this week** and remind each client.",
        "When the premium is paid, click **Mark renewed**.",
      ],
      tip: "Start the renewal conversation fifteen days before the due date; don't rely on the grace period, because a lapsed policy is hard to revive.",
      mistakes: [
        { mistake: "Not clicking Mark renewed after payment.", cost: "The policy keeps showing as due and the next year's reminder is wrong." },
      ],
      openIn: { href: "/dashboard/insurance/renewals", label: "Open Insurance Renewals" },
      terms: [
        { term: "Renewal", meaning: "Paying the next premium so cover continues." },
        { term: "Lapse", meaning: "Cover stops because the premium was not paid in time." },
        { term: "Mark renewed", meaning: "Record the premium as paid and move the due date forward." },
      ],
      quiz: [
        { q: "Which tab is the most urgent?", options: ["Overdue (in grace)", "Due in 30 days", "All", "None"], answer: 0, why: "Those clients are already inside the grace period." },
        { q: "What does Mark renewed do?", options: ["Records payment and moves the due date", "Deletes the policy", "Emails the insurer", "Nothing"], answer: 0, why: "It stamps the payment and advances the next due date." },
        { q: "When should the renewal conversation start?", options: ["About 15 days before the due date", "After the policy lapses", "On the due date only", "Never"], answer: 0, why: "Early reminders leave time to arrange the payment." },
      ],
    },
    {
      slug: "claims",
      title: "Claims and documents",
      minutes: 3,
      video: { version: 1, seconds: 53 },
      hook: "The moment that proves the policy was worth it.",
      what:
        "The **Claims** tab — under **Life Insurance** for life claims, under **General Insurance** for health and motor — lists every claim with its status — **Claim Intimated**, **File Awaited**, **Under Process**, **Settled** and more. A claim's page shows the **Status timeline**, the details and a **Documents** checklist; **Edit claim** changes the status.",
      why: [
        "The status tells you who the claim is waiting on: the client, your team or the insurer.",
        "The documents checklist stops a file going in incomplete.",
        "A well-handled claim keeps the family as a client for life.",
      ],
      example: {
        title: "A health claim",
        body: [
          "Naina's reimbursement claim is in File Awaited. Kavita asks for the hospital bills, adds them under Documents, and moves the status to File Received the same day.",
        ],
      },
      scenarios: [
        { situation: "A claim is in File Awaited.", action: "Tell the client exactly which documents are missing." },
        { situation: "The insurer raises a query.", action: "Set the status to Query and answer it within a day." },
      ],
      steps: [
        "Open **Planning Tools → General Insurance** (or Life Insurance for a life claim) and choose the **Claims** tab.",
        "Filter by status, for example **File Awaited**, and open the claim.",
        "Add each paper under **Documents**; change the status with **Edit claim**.",
      ],
      tip: "While a claim is open, update the client every week: service at claim time is what builds trust.",
      mistakes: [
        { mistake: "Leaving the status unchanged after submitting the file.", cost: "The claim looks stuck with the client and nobody follows up with the insurer." },
      ],
      openIn: { href: "/dashboard/insurance-claims", label: "Open Insurance Claims" },
      terms: [
        { term: "Intimation", meaning: "Telling the insurer that a claim is coming." },
        { term: "Reimbursement", meaning: "The client pays first and the insurer pays them back." },
        { term: "Cashless", meaning: "The insurer pays the hospital or garage directly." },
      ],
      quiz: [
        { q: "Where are claims tracked?", options: ["The Claims tab of Life or General Insurance", "Leads", "Business Entries", "Reports only"], answer: 0, why: "Every claim is under the Claims tab." },
        { q: "File Awaited means the claim is waiting on…", options: ["The client's documents", "The insurer", "Nobody", "The RM's target"], answer: 0, why: "The file is still to come from the client." },
        { q: "How often should the client hear from you on an open claim?", options: ["Every week", "Only at settlement", "Never", "Once a year"], answer: 0, why: "Regular updates keep the client's trust." },
      ],
    },
    {
      slug: "commission",
      title: "Insurance commission",
      minutes: 2,
      video: { version: 1, seconds: 46 },
      hook: "Check that every policy paid what it should.",
      what:
        "The **Commission** tab (Planning Tools → Life Insurance → Commission) shows the premium book **By insurer** with an estimated renewal commission, and **Commission received** — the payouts you log with **Add commission** (insurer, policy number, gross amount, TDS).",
      why: [
        "Commission received is the firm's real insurance income.",
        "Logging each payout makes missing commission visible.",
        "By insurer shows where the book is concentrated.",
      ],
      example: {
        title: "Monthly statement",
        body: [
          "HDFC Life's statement arrives. Kavita adds ₹1,850 gross with ₹93 TDS for Hardik's term policy. One policy is missing from the statement, so she writes to the insurer that day.",
        ],
      },
      scenarios: [
        { situation: "An insurer's statement arrives.", action: "Add each payout with Add commission." },
        { situation: "A policy is missing from the statement.", action: "Ask the insurer the same month." },
      ],
      steps: [
        "Open **Planning Tools → Life Insurance** and choose the **Commission** tab.",
        "Click **Add commission** and fill the insurer, policy number, gross amount and TDS.",
        "**Save** — the receipt appears under Commission received.",
      ],
      tip: "Match commission to the insurer's statement every month, and query any policy missing from it the same month.",
      mistakes: [
        { mistake: "Recording only the net amount.", cost: "TDS cannot be reconciled at year end." },
      ],
      openIn: { href: "/dashboard/insurance/commission", label: "Open Insurance Commission" },
      terms: [
        { term: "Gross commission", meaning: "Commission before tax is deducted." },
        { term: "TDS", meaning: "Tax deducted at source by the insurer." },
        { term: "Net amount", meaning: "Gross commission less TDS — what reaches the bank." },
      ],
      quiz: [
        { q: "Where do you record a commission payout?", options: ["Commission tab → Add commission", "Leads", "SIP Book", "Tasks"], answer: 0, why: "Payouts are logged with Add commission." },
        { q: "What is TDS?", options: ["Tax deducted at source", "A policy type", "A claim status", "A nominee"], answer: 0, why: "The insurer deducts tax before paying." },
        { q: "How often should commission be matched?", options: ["Every month", "Every five years", "Never", "Only if asked"], answer: 0, why: "Monthly matching catches missing payouts early." },
      ],
    },
  ],
};
