import type { StarterGuide } from "./types";

export const PLANNING_GUIDES: StarterGuide[] = [
  {
    slug: "guide-calculators",
    folder: "guide-planning",
    title: "Calculators and meeting packs",
    hook: "SIP, goal, retirement and protection calculators — grouped into ready-made packs for client meetings.",
    minutes: 3,
    shots: [{ file: "calculators", caption: "Meeting packs on top, then the full calculator library by category." }, { file: "nav-calculators", caption: "Find it: the highlighted item opens this page." }],
    body: `The Calculators page gives you the numbers to use in a client conversation.

![Calculators](shot:1)

## Use a meeting pack

Packs put the right calculators in the order you would use them:

- **First discovery** — Money Personality Quiz, REAL Statement (Net Worth & Cashflow), Goal Planner.
- **Win the SIP** — FD vs Equity Gap, Crorepati Countdown, Cost of Pausing a SIP.
- **Portfolio review** — Portfolio Health Score, Fund Overlap, Asset Allocation Review, Expense-Ratio Drag.
- **Retirement confidence** — FIRE Number, Will My Money Last?, Retirement Bucket Strategy, Financial-Freedom Builder.
- **Family protection** — Human Life Value, Child Education, Family Wealth Plan.

Click the first (blue) calculator to start, then follow the numbered ones.

## Find any calculator

![Find it: the highlighted item opens this page.](shot:2)

1. Open **Planning Tools → Calculators**.
2. Type in **Search calculators by name** or scroll the categories (SIP & Wealth Building, Goals & Planning and more).
3. Click a calculator, enter the client's numbers and read the result.

## Assumptions

Click **Assumptions** (top right) to see and set the return, inflation and other defaults the calculators use, so every calculation reflects the firm's view.`,
  },
  {
    slug: "guide-goals",
    folder: "guide-planning",
    title: "Goals — plan and track client goals",
    hook: "Record a client's goal, link holdings to it and see whether the SIP is enough.",
    minutes: 3,
    shots: [{ file: "goals", caption: "Goals with target, linked value, projection, required SIP and the gap." }, { file: "nav-goals", caption: "Find it: the highlighted item opens this page." }],
    body: `A goal turns "I want to buy a house" into a target amount, a year and a monthly SIP.

![Goals](shot:1)

## Add a goal

![Find it: the highlighted item opens this page.](shot:2)

1. Open **Planning Tools → Goals** and click **New goal**.
2. Pick the client, the goal type (House, Child Education, Retirement…), the target amount and the target year.
3. Link existing holdings and note the existing SIP.
4. Save.

## Read the list

- **Target** is what is needed, **Linked** what is already earmarked and **Projected** what the linked money should grow to, shown as a percentage of the target.
- **Req. SIP** is the monthly SIP needed, **Existing SIP** what the client already pays, and **Gap** the shortfall.
- The status reads **On track** or **Off track**.

Use search, sort and filters to focus on clients whose goals are off track.`,
  },
  {
    slug: "guide-financial-health-check",
    folder: "guide-planning",
    title: "Financial Health Check",
    hook: "One printable document with a client's cash flow, assets, protection and goals — filled in from what the CRM already holds.",
    minutes: 3,
    shots: [{ file: "fhc", caption: "Financial Health Check list, before the first check is created." }, { file: "nav-fhc", caption: "Find it: the highlighted item opens this page." }],
    body: `A Financial Health Check shows the client where they stand in one document you can print and share.

![Financial Health Check](shot:1)

## Create one

![Find it: the highlighted item opens this page.](shot:2)

1. Open **Planning Tools → Financial Health Check** and click **New Health Check**.
2. Pick an existing client. The check fills itself from the CRM:
   - age from the date of birth, and spouse and children from the family;
   - mutual funds by asset class and live fixed deposits as debt;
   - in-force life and health cover with premiums;
   - live goals with their current value and SIP.
3. Complete what the CRM cannot know — income, expenses and loans — and save.
4. Print or share the document with the client.

Only blanks are filled in; whatever you type stays. You can also start from a completed fact-find. Use **Export** to download the list.`,
  },
  {
    slug: "guide-proposals",
    folder: "guide-planning",
    title: "Proposals — branded recommendations for clients",
    hook: "Build a mutual fund, insurance, PMS or AIF proposal, download it as a PDF and track it until accepted.",
    minutes: 3,
    shots: [{ file: "proposals", caption: "Proposals by status: Draft, Sent, Accepted, Rejected, Expired." }, { file: "nav-proposals", caption: "Find it: the highlighted item opens this page." }],
    body: `A proposal is the branded document you give a client or prospect with your recommendation.

![Proposals](shot:1)

## Build and send

![Find it: the highlighted item opens this page.](shot:2)

1. Open **Planning Tools → Proposals** and click **New proposal**.
2. Choose the recipient (a client or lead), the product type and add the recommendation.
3. Save as a **Draft**, download the PDF and send it. Sending moves it to **Sent**.
4. When the client decides, mark it **Accepted** or **Rejected**. Unanswered proposals become **Expired**.

## Track

- The tabs show how many proposals are in each status; **List** and **Pipeline** change the view.
- A proposal can be linked to the opportunity it answers; sending or accepting it moves that opportunity's journey on automatically.`,
  },
  {
    slug: "guide-insurance-policies",
    folder: "guide-planning",
    title: "Insurance — Life and General policies",
    hook: "Keep life policies and general policies (health, motor, fire and the rest) in their own registers, with cover, premium and due dates.",
    minutes: 3,
    shots: [{ file: "insurance", caption: "The policy register and its tabs. This picture is from before the split: Life Insurance and General Insurance each have this layout, with their own policies." }, { file: "nav-insurance", caption: "Find it: Life Insurance and General Insurance are where this older picture shows Insurance." }],
    body: `Insurance has two parts, **Life Insurance** and **General Insurance**. Each has its own policy register and its own tabs.

![The policy register and its tabs. This picture is from before the split: Life Insurance and General Insurance each have this layout, with their own policies.](shot:1)

## Life or General

The **policy type** decides where a policy is listed:

- **Life Insurance** — Term Life, ULIP, Endowment, Money-back and Life — Other.
- **General Insurance** — every other type: Health, Critical Illness, Personal Accident, Motor, Travel, Home, Fire / Property, Marine, Burglary, Workmen Comp, Group Personal Accident, Group Health and General — Other.

## Add a policy

![Find it: Life Insurance and General Insurance are where this older picture shows Insurance.](shot:2)

1. Open **Planning Tools → Life Insurance** or **General Insurance** (some firms have them in an **Insurance** menu group). Click **New life policy** or **New general policy**, or **Import** a list.
2. Choose the client, insurer and plan, the policy type, the sum assured (life) or sum insured (general), the premium and frequency, and the start date.
3. Save. The policy appears with its status.

The switch at the top of the form moves between Life and General, and the policy types and sections follow it. A life policy asks for a **Maturity date**, a general policy for an **Expiry date**. If a document you upload belongs to the other side, the form says so and offers to switch. An imported row is listed by its policy type.

## Read the register

Columns include plan and insurer, type, client, premium, frequency, start, nominee and status. Life Insurance shows **Sum assured**, **Maturity** and **Next due**; General Insurance shows **Sum insured**, **Expiry** and **Renewal due**. Search by policy number, plan, insurer or client, and filter or export. The counts, filters and export cover the side you are on.

## Other tabs

The tabs stay on the side you are on.

- **Renewals** — see the [renewals guide](/knowledge-base/guide-insurance-renewals).
- **Claims** — see the [claims guide](/knowledge-base/guide-insurance-claims).
- **Protection gap** — see the [protection gap guide](/knowledge-base/guide-protection-gap).
- **Commission** — see the [commission guide](/knowledge-base/guide-insurance-commission).`,
  },
  {
    slug: "guide-insurance-renewals",
    folder: "guide-planning",
    title: "Insurance renewals — never let a policy lapse",
    hook: "See what is overdue, due this week or due within 30 days, and chase it in time.",
    minutes: 2,
    shots: [{ file: "insurance-renewals", caption: "Renewals counts: overdue (in grace), due this week, due in 30 days, lapsing (picture from before the Life / General split)." }, { file: "nav-insurance-renewals", caption: "Find it: open Life Insurance or General Insurance, where this older picture shows Insurance, then Renewals." }],
    body: `The Renewals tab lists policies by how close the premium is. Life Insurance and General Insurance each list their own.

![Renewals counts: overdue (in grace), due this week, due in 30 days, lapsing (picture from before the Life / General split).](shot:1)

## Work the renewals

![Find it: open Life Insurance or General Insurance, where this older picture shows Insurance, then Renewals.](shot:2)

1. Open **Planning Tools → Life Insurance** or **General Insurance** and choose the **Renewals** tab.
2. Read the four counts: **Overdue (in grace)**, **Due this week**, **Due in 30 days**, **Lapsing (past grace)**.
3. Click a count to list those policies, contact the client, and mark the policy renewed when the premium is paid.

Use **Export** to download the list for the side you are on.`,
  },
  {
    slug: "guide-insurance-claims",
    folder: "guide-planning",
    title: "Insurance claims — log and follow through",
    hook: "Record a claim, move it through each stage and keep the claim's documents in order.",
    minutes: 3,
    shots: [{ file: "insurance-claims", caption: "Claims by stage, from Claim Intimated to Settled (picture from before the Life / General split)." }, { file: "nav-insurance-claims", caption: "Find it: open Life Insurance or General Insurance, where this older picture shows Insurance, then Claims." }],
    body: `The Claims tab tracks a claim from intimation to settlement.

![Claims by stage, from Claim Intimated to Settled (picture from before the Life / General split).](shot:1)

## Log a claim

![Find it: open Life Insurance or General Insurance, where this older picture shows Insurance, then Claims.](shot:2)

1. Open **Planning Tools → Life Insurance** or **General Insurance**, choose the **Claims** tab and click **New claim** (or **Log a claim** on an empty list).
2. Pick the policy and record the claim details. The list of policies holds the side you came from.
3. Save. The claim starts at **Claim Intimated**.

A claim is listed on the side of the policy it is linked to. A claim with **no linked policy is listed under General Insurance**, so pick the policy when you log a life claim.

## Move it forward

The stage strip lists **Claim Intimated**, **File Awaited**, **File Received**, **Add Info Awaited**, **Query**, **Query Replied**, **Under Process** and the settled and rejected outcomes, each with a count. Update the status as the insurer responds. Every change is recorded.

## Documents and follow-up

Each claim has a document checklist that follows the product. A claim's next action is a task, so nothing is left without a follow-up.

**Settlement scorecard** opens the settlement performance view. The counts, the scorecard and **Export** cover the side you are on.`,
  },
  {
    slug: "guide-protection-gap",
    folder: "guide-planning",
    title: "Protection-gap radar",
    hook: "Find clients with no life or health cover, and see an indicative cover needed.",
    minutes: 2,
    shots: [{ file: "protection-gap", caption: "Clients with a cover gap, with indicative cover needed and AUM (picture from before the Life / General split)." }, { file: "nav-protection-gap", caption: "Find it: open Life Insurance or General Insurance, where this older picture shows Insurance, then Protection gap." }],
    body: `Use this to find the conversations worth having about protection. Under **Life Insurance** it shows clients with no life cover; under **General Insurance**, clients with no health cover.

![Clients with a cover gap, with indicative cover needed and AUM (picture from before the Life / General split).](shot:1)

## Read the radar

![Find it: open Life Insurance or General Insurance, where this older picture shows Insurance, then Protection gap.](shot:2)

1. Open **Planning Tools → Life Insurance** or **General Insurance** and choose the **Protection gap** tab. Choose **Firm-wide** or **My book**.
2. The count at the top is the **Life gap** or the **Health gap** for that side.
3. A row shows the client, the gap (**No life** or **No health**), an indicative **Cover needed** for that gap and the client's AUM.
4. Use the icons at the end of a row to message or call the client, or to draft an insurance proposal.

A gap means no active or in-progress policy of that type for the client or anyone in their family. **Cover needed** is an indicative estimate by client segment, not a precise Human Life Value — confirm it with a needs analysis. Update the policy register to clear a gap.`,
  },
  {
    slug: "guide-insurance-commission",
    folder: "guide-planning",
    title: "Insurance commission",
    hook: "Premium book by insurer, commission received net of TDS and an estimate of renewal income.",
    minutes: 2,
    shots: [{ file: "insurance-commission", caption: "Commission by insurer, and the payouts you have recorded (picture from before the Life / General split)." }, { file: "nav-insurance-commission", caption: "Find it: open Life Insurance or General Insurance, where this older picture shows Insurance, then Commission." }],
    body: `The Commission tab shows what the insurance book earns, for Life Insurance and General Insurance separately.

![Commission by insurer, and the payouts you have recorded (picture from before the Life / General split).](shot:1)

## Record a payout

![Find it: open Life Insurance or General Insurance, where this older picture shows Insurance, then Commission.](shot:2)

1. Open **Planning Tools → Life Insurance** or **General Insurance** and choose the **Commission** tab.
2. Click **Add commission** and enter the date, insurer, amount, TDS and, if you have it, the policy number.
3. Save. It appears under **Commission received**, with the year-to-date net.

A payout is listed on the side of the policy whose number you enter. With no matching policy it stays on the side you added it from; older payouts that match no policy are under General Insurance.

## Read the table

**By insurer** lists the policies, active policies and premium book, the commission recorded on policies at entry (an estimate) and an estimated renewal income per year at 5% of active premium. Actual rates vary by line and insurer.`,
  },
];
