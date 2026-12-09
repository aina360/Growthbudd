import type { Track } from "../types";

/** Track 1 — what an MFD business owner should track, and why. */
export const RUN_YOUR_BUSINESS: Track = {
  key: "run-your-business",
  title: "Run your MFD business: what to track, and why",
  audience: "Owners and partners",
  roles: ["owner", "branch_head"],
  summary: "The handful of numbers that decide whether a distribution practice grows, how they connect, and the weekly habit that keeps them honest.",
  icon: "TrendingUp",
  lessons: [
    {
      slug: "six-numbers",
      title: "The six numbers of an MFD practice",
      minutes: 5,
      video: { version: 3, seconds: 71 },
      hook: "AUM, SIP book, net business, net SIP, active clients, trail — and how each one feeds the next.",
      what:
        "Six numbers describe a mutual fund distribution practice: **AUM** (what clients hold through you), the **SIP book** (monthly money that comes in on its own), **net business** (purchases minus redemptions), **net SIP** (SIPs added minus stopped), **active clients**, and **trail income** (what the AMCs pay you each year on AUM).",
      why: [
        "They form a chain: **SIPs and net business grow AUM; AUM pays trail; trail pays the firm.** Watching only one link hides a break in another.",
        "Trail is roughly **AUM × your average trail rate**. At around 0.75% a year, every ₹100 crore of AUM is about ₹75 lakh of annual income — so a 10% fall in AUM is a 10% pay cut for the firm.",
        "The SIP book is **next year's AUM, already committed**. A ₹40 lakh monthly SIP book adds about ₹4.8 crore of fresh money a year before the market does anything.",
      ],
      example: {
        title: "Demo Wealth Advisors, end of the year",
        body: [
          "AUM ₹180 Cr (up 22%), SIP book ₹62 L a month, net business ₹14 Cr, net SIP +₹6 L, 1,450 active clients, trail about ₹1.3 Cr.",
          "The owner notices AUM grew 22% but net business was only ₹14 Cr — about 8% of opening AUM. Most of the growth was the market. The SIP book, not the market, is what she can count on next year.",
        ],
      },
      scenarios: [
        { situation: "AUM is up 25% and the team wants a celebration.", action: "Split it: how much was net business and SIPs, how much was the market? Celebrate the first; be grateful for the second." },
        { situation: "Trail income fell although AUM is flat.", action: "Check the mix: money may have moved from equity to debt or liquid funds, which pay less trail. AUM mix on the Owner Dashboard shows it." },
        { situation: "Net SIP is negative two months running.", action: "More SIPs are stopping than starting. Open SIP Book → Rejections and At risk and find out why before it shows in AUM." },
      ],
      steps: [
        "Open the **Owner Dashboard**. The KPI row shows AUM, SIP book, net business, net SIP added, new clients vs target, clients and insurance premium.",
        "Note which tiles say **Balance today** (AUM, SIP book) and which cover the period (everything else).",
        "Set the period to **This FY** and compare with last year.",
        "Open **Reports → Trail Forecast** to see the income the current AUM implies.",
      ],
      mistakes: [
        { mistake: "Judging the year by AUM alone.", cost: "A good market hides a team that sold nothing; a bad market hides a team that sold well." },
        { mistake: "Ignoring the SIP book because the amounts are small.", cost: "SIPs are the only growth that does not depend on the next sales meeting." },
      ],
      openIn: { href: "/dashboard", label: "Open the Owner Dashboard" },
      quiz: [
        { q: "Trail income is roughly…", options: ["SIP book × 12", "AUM × average trail rate", "Net business × 2%", "Number of clients × ₹1,000"], answer: 1, why: "AMCs pay trail as a yearly percentage of the assets your clients hold." },
        { q: "AUM rose 25%, net business was 5% of opening AUM. What drove most of the growth?", options: ["The sales team", "The market", "New SIPs", "Insurance"], answer: 1, why: "Only about a fifth came from money the team brought in; the rest was market movement." },
        { q: "Why is the SIP book called next year's AUM?", options: ["It is invested next year only", "It is money already committed to arrive every month", "It is a forecast by AMFI", "It is not related to AUM"], answer: 1, why: "Every running SIP brings fresh money in each month without a new sale." },
        { q: "Trail fell while AUM stayed flat. A likely reason?", options: ["Clients moved money from equity to debt or liquid funds", "More SIPs started", "The CRM changed", "Trail never changes"], answer: 0, why: "Debt and liquid funds pay lower trail than equity, so the mix shift lowers income at the same AUM." },
      ],
    },
    {
      slug: "aum-vs-net-business",
      title: "AUM vs net business: market vs effort",
      minutes: 4,
      video: { version: 3, seconds: 60 },
      hook: "Pay and praise people for the money they moved, not for what the market did.",
      what:
        "AUM is a **balance** — it moves with the market every day. Net business is **flow** — purchases and SIP instalments minus redemptions in a period. The CRM labels balances \"Balance today\" so nobody reads them as sales.",
      why: [
        "The classic error in a distribution firm is **\"My AUM grew 7% this month\" read as sales**. In a rising market, an RM who did nothing looks like a star.",
        "Net business is what an RM controls: bringing money in and keeping it from leaving. That is why **targets and dashboards count booked business entries**, not AUM change.",
        "Redemptions are part of the score. A ₹50 lakh purchase and a ₹45 lakh redemption the same month is ₹5 lakh of net business, not ₹50 lakh.",
      ],
      example: {
        title: "Two RMs in a strong quarter",
        body: [
          "Rahul's AUM grew 9% and Kavita's 6%. On AUM alone, Rahul wins.",
          "Net business tells a different story: Rahul brought in ₹40 L and lost ₹55 L to redemptions (net −₹15 L). Kavita brought in ₹1.2 Cr with ₹20 L redeemed (net +₹1 Cr). Rahul's book simply held more equity in a rising market.",
        ],
      },
      scenarios: [
        { situation: "An RM's net business is negative this month.", action: "Open their redemptions: a single client retiring is normal; many small exits point to service gaps." },
        { situation: "The market fell 8% and the team is demoralised by AUM.", action: "Show net business and SIPs added — the effort numbers — which may be their best month." },
        { situation: "Someone asks why the dashboard business differs from the registrar's transaction list.", action: "Dashboards count booked business entries; the registrar confirms them days later. Both are linked, not added." },
      ],
      steps: [
        "On the Owner Dashboard, compare the **AUM** tile with **Net business** for the same period.",
        "Open the **Team** card to see net business by RM.",
        "Click an RM's figure to open the business entries behind it.",
      ],
      mistakes: [
        { mistake: "Ranking RMs by AUM growth.", cost: "You reward whoever held the most equity in a bull market, and punish them in a bear market." },
        { mistake: "Counting gross purchases only.", cost: "An RM whose clients are leaving still looks productive." },
      ],
      openIn: { href: "/dashboard/business-entries", label: "Open Business Entries" },
      quiz: [
        { q: "Purchases ₹50 L, redemptions ₹45 L. Net business is…", options: ["₹50 L", "₹95 L", "₹5 L", "₹45 L"], answer: 2, why: "Net business is purchases minus redemptions." },
        { q: "Why do dashboards mark AUM \"Balance today\"?", options: ["It is updated only at night", "So it is not mistaken for money moved in the period", "Because it is an estimate", "To hide it"], answer: 1, why: "AUM is a balance that moves with the market; the label stops it being read as sales." },
        { q: "What do the firm's targets count?", options: ["AUM growth", "Booked business entries", "Number of calls", "Trail income"], answer: 1, why: "Targets follow booked business — the work the team actually did." },
      ],
    },
    {
      slug: "sip-book",
      title: "The SIP book: your recurring revenue",
      minutes: 4,
      video: { version: 3, seconds: 62 },
      hook: "A stopped SIP is not one lost month — it is years of lost trail.",
      what:
        "The SIP book is the total monthly value of all active SIPs of live clients (quarterly and other frequencies converted to a monthly figure). It has three movements: **SIPs added, SIPs stopped, and SIPs rejected** (a debit that failed).",
      why: [
        "SIPs compound twice: the client's money grows, and **your AUM grows every month** without a new sale.",
        "A ₹5,000 SIP running ten years puts about ₹6 lakh in and, at 12% a year, is worth around ₹11–12 lakh — **all of it trail-earning AUM**. Stopping it in year one loses that whole future.",
        "SIP movement is an **early warning**: clients usually stop SIPs months before they redeem.",
      ],
      example: {
        title: "Net SIP, not new SIP",
        body: [
          "In June, Demo Wealth Advisors added 85 SIPs worth ₹6.2 L a month — a record. But 70 SIPs worth ₹5.9 L stopped.",
          "Net SIP was +₹30,000. The record sales month barely moved the book. The owner's next question: why did 70 stop?",
        ],
      },
      scenarios: [
        { situation: "Many SIPs end this quarter because their tenure is over.", action: "Ending is not stopping by choice. Ask the RM to renew them before the last instalment — a renewal is the easiest SIP to win." },
        { situation: "A client wants to pause their SIP for three months.", action: "Pausing keeps the SIP alive; stopping ends it. Offer the pause." },
        { situation: "The SIP book fell but no SIPs were stopped.", action: "Check rejections — failed debits silently take SIPs off the book." },
      ],
      steps: [
        "Open **SIP Book** in the sidebar: the Book tab lists every active SIP.",
        "On the Owner Dashboard, read **SIP added and stopped** and **SIP health**.",
        "Use the **Rejections** and **At risk** tabs in SIP Book for the problem SIPs.",
      ],
      mistakes: [
        { mistake: "Celebrating new SIPs without looking at stopped ones.", cost: "The book can shrink in your best sales month." },
        { mistake: "Letting tenures expire unnoticed.", cost: "Clients who were happy to continue simply drop off the book." },
      ],
      openIn: { href: "/dashboard/sips", label: "Open SIP Book" },
      quiz: [
        { q: "85 SIPs added (₹6.2 L/month), 70 stopped (₹5.9 L/month). Net SIP?", options: ["+₹6.2 L", "+₹30,000", "−₹5.9 L", "+15 SIPs only"], answer: 1, why: "Net SIP is the value added minus the value stopped." },
        { q: "Why is a stopped SIP costly?", options: ["The client pays a penalty", "It removes years of future AUM and trail", "The AMC fines the distributor", "It is not costly"], answer: 1, why: "Every future instalment and its growth would have been trail-earning AUM." },
        { q: "A client wants a break for three months. Best option?", options: ["Stop the SIP", "Pause it", "Redeem the units", "Ignore the request"], answer: 1, why: "A pause keeps the SIP alive; a stop ends it." },
      ],
    },
    {
      slug: "sip-rejections",
      title: "SIP rejections and at-risk SIPs",
      minutes: 4,
      video: { version: 3, seconds: 60 },
      hook: "A bounced SIP left alone becomes a stopped SIP. Act within 48 hours.",
      what:
        "A rejection is a SIP debit that failed — insufficient funds, a mandate problem, a closed account. **At risk** SIPs are those showing warning signs (repeated rejections, a mandate ending, a tenure closing). Both come from the registrar files.",
      why: [
        "After repeated failed debits, the AMC can **cancel the SIP**. A rejection is the last chance to save it.",
        "Most rejections are **fixable in one call**: money moved to the wrong account, a mandate limit too low, a new bank account.",
        "Rejections tell you about the **client's situation** — a run of them can mean a job change or cash stress, which an RM should know about.",
      ],
      example: {
        title: "Three bounces, three stories",
        body: [
          "Ankit's SIP bounced for insufficient funds — salary came on the 7th, SIP date is the 5th. The RM moved the SIP date: saved.",
          "Farah's mandate was for ₹10,000 but she topped up to ₹15,000: the bank refused. A new mandate fixed it.",
          "Mr. Iyer's account was closed after he changed banks. The RM registered a new mandate with the new account the same week.",
        ],
      },
      scenarios: [
        { situation: "Rejection reason is \"insufficient funds\" for the first time.", action: "Call the client within 48 hours; suggest a date after their salary credit." },
        { situation: "Same SIP rejected three months in a row.", action: "Treat it as at risk: a meeting, not a message. The client may be under strain or about to stop." },
        { situation: "Reason says \"mandate not registered\" or \"mandate limit exceeded\".", action: "Operations registers a new or higher mandate; the RM tells the client to expect the bank's approval request." },
      ],
      steps: [
        "Open **SIP Book → Rejections** (and At risk).",
        "Each rejection usually has a follow-up task for the client's RM — open it from the client or Tasks.",
        "Call, fix the cause, note the outcome and complete the task.",
        "Owners: watch the rejection count on the Owner Dashboard's SIP health and Needs attention cards.",
      ],
      mistakes: [
        { mistake: "Sending a generic \"your SIP failed\" message and waiting.", cost: "The client ignores it; the next debit fails too." },
        { mistake: "Not recording why it bounced.", cost: "The same problem repeats next month with no history to go on." },
      ],
      openIn: { href: "/dashboard/sip-rejections", label: "Open SIP Rejections" },
      quiz: [
        { q: "How soon should an RM act on a SIP rejection?", options: ["Within 48 hours", "At the next review", "After three rejections", "Never — the AMC handles it"], answer: 0, why: "The sooner the cause is fixed, the less chance the next debit fails and the SIP is cancelled." },
        { q: "Salary arrives on the 7th; the SIP date is the 5th. Fix?", options: ["Stop the SIP", "Move the SIP date after the salary credit", "Increase the SIP", "Change the fund"], answer: 1, why: "Matching the debit date to the salary credit removes the cause." },
        { q: "The same SIP bounced three months running. What does it call for?", options: ["Another automated message", "A proper conversation — the client may be under strain", "Nothing", "Delete the SIP from the CRM"], answer: 1, why: "Repeated failures signal something has changed in the client's life." },
      ],
    },
    {
      slug: "concentration",
      title: "Client concentration",
      minutes: 3,
      video: { version: 3, seconds: 58 },
      hook: "If ten clients are 40% of your AUM, one unhappy family is a bad year.",
      what:
        "Concentration is how much of your AUM sits with your biggest clients and families. The **Top clients** card on the Owner Dashboard shows them; the client book and client mix show how the rest is spread.",
      why: [
        "A concentrated book is **fragile**: one family moving to a bank's wealth desk can take 10–15% of your trail with it.",
        "Your top clients deserve **the firm's best service** — reviews on time, an owner-level relationship, no missed requests.",
        "A growing base of mid-sized clients and SIPs is what makes a practice **valuable and sellable** later.",
      ],
      example: {
        title: "One family, ₹22 crore",
        body: [
          "At Demo Wealth Advisors, the Shah family holds ₹22 Cr of the firm's ₹180 Cr. Their RM left last year and no review has happened since.",
          "The owner assigns a senior RM, sets a quarterly review and personally attends the next meeting. Six months later the family adds ₹3 Cr.",
        ],
      },
      scenarios: [
        { situation: "A top-10 client has had no meeting in six months.", action: "Book a review this month; the owner or branch head attends." },
        { situation: "A top client's RM resigns.", action: "Reassign the family the same day and introduce the new RM personally — exits often follow an RM change." },
        { situation: "Your top 10 hold more than a third of AUM.", action: "Make broad-base growth (SIPs, new families) an explicit target for the year." },
      ],
      steps: [
        "Open the **Top clients** card on the Owner Dashboard.",
        "Open each top family and check last meeting and next review on the client summary.",
        "Use **Families** to see the household together — concentration is a family risk, not just one PAN.",
      ],
      mistakes: [
        { mistake: "Treating the biggest clients like everyone else.", cost: "They are the ones competitors call first." },
        { mistake: "Looking at individuals, not families.", cost: "Five PANs of one household can be your single largest exposure." },
      ],
      openIn: { href: "/dashboard/families", label: "Open Families" },
      quiz: [
        { q: "Why is a concentrated book risky?", options: ["SEBI limits it", "One family leaving can take a large share of trail", "It lowers NAVs", "It is not risky"], answer: 1, why: "Trail follows AUM; if much of it sits with few clients, one exit hurts a lot." },
        { q: "A top client's RM resigns. Best move?", options: ["Wait for the client to call", "Reassign the same day and introduce the new RM personally", "Send an automated email", "Let the client choose an RM later"], answer: 1, why: "RM changes are when relationships are most likely to move; a personal handover protects them." },
        { q: "Concentration should be judged by…", options: ["Individual PANs only", "Families/households", "Number of SIPs", "City"], answer: 1, why: "A family decides together; several PANs of one household are one exposure." },
      ],
    },
    {
      slug: "retention",
      title: "Retention and churn signals",
      minutes: 4,
      video: { version: 3, seconds: 52 },
      hook: "Clients rarely leave without warning. The signals are already in the CRM.",
      what:
        "Churn is a client leaving — full redemption, SIPs stopped, money moved elsewhere. The signals come first: **stopped or bouncing SIPs, partial redemptions, no contact for months, complaints, an RM change**. The Churn-risk Radar in Reports brings them together.",
      why: [
        "Keeping a client is far **cheaper than winning one**. A retained ₹50 lakh client keeps paying trail with no acquisition cost.",
        "A redemption is often **a conversation that did not happen**: a goal reached, a scare in the market, a better offer elsewhere.",
        "Regular contact is the strongest retention tool. A client called every quarter rarely surprises you.",
      ],
      example: {
        title: "The quiet exit",
        body: [
          "Mrs. Menon stopped two SIPs in March, redeemed ₹4 L in May and had no meeting for nine months. In August she moved ₹38 L to her bank.",
          "Every one of those signals was in the CRM. A review in March would very likely have saved the relationship.",
        ],
      },
      scenarios: [
        { situation: "A client makes a partial redemption with no explanation.", action: "Call within a week: understand the need (a goal, a purchase, an emergency) and offer the right alternative — an SWP, a loan against funds, or nothing at all." },
        { situation: "A client appears on the Churn-risk Radar.", action: "The RM books a review; for large clients, the branch head joins." },
        { situation: "A client complains.", action: "Resolve it fast and follow up after — a well-handled complaint often increases loyalty." },
      ],
      steps: [
        "Open **Reports → Churn-risk Radar** to see clients with warning signs.",
        "Open the client and check SIPs, recent redemptions and last contact.",
        "Book a meeting or create a follow-up task for the RM.",
      ],
      mistakes: [
        { mistake: "Processing redemptions without asking why.", cost: "You never learn what is pushing clients away." },
        { mistake: "Contacting clients only to sell.", cost: "Clients pick up for advice, not pitches — and stop picking up." },
      ],
      openIn: { href: "/dashboard/reports/churn-risk", label: "Open Churn-risk Radar" },
      quiz: [
        { q: "Which is a churn warning sign?", options: ["A new SIP", "SIPs stopped and no contact for months", "A KYC update", "A birthday"], answer: 1, why: "Stopped SIPs and silence usually come before an exit." },
        { q: "A partial redemption with no explanation. What do you do?", options: ["Process it and move on", "Call to understand the need and offer the right option", "Block it", "Send a marketing email"], answer: 1, why: "A redemption is often a need you can meet better — or a warning you need to hear." },
        { q: "Why is retention worth so much?", options: ["Retained clients keep paying trail with no acquisition cost", "SEBI rewards it", "It reduces taxes", "It is not important"], answer: 0, why: "Winning a new client costs time and effort; keeping one keeps the trail flowing." },
      ],
    },
    {
      slug: "lead-funnel",
      title: "The lead funnel",
      minutes: 4,
      video: { version: 3, seconds: 55 },
      hook: "Where your prospects stall, and which sources actually turn into clients.",
      what:
        "Every prospect moves through the Leads board's stages, from a new enquiry to a meeting, a proposal and finally Won (converted to a client) or Lost. The **Lead funnel** and **Lead sources** cards show how many reach each stage and where they came from.",
      why: [
        "A funnel shows **where leads die**. Many leads but few meetings means slow follow-up; many proposals but few wins means the proposal or the price is the problem.",
        "Sources are not equal. Referrals usually convert far better than cold lists — knowing this tells you **where to spend time and money**.",
        "A lead without a next step is a lost lead. Every open lead should have an owner and a follow-up task.",
      ],
      example: {
        title: "100 leads, 8 clients",
        body: [
          "Last quarter: 100 new leads → 45 contacted → 22 meetings → 14 proposals → 8 won.",
          "The biggest drop is between new and contacted: 55 leads never got a call. The owner sets a rule — every lead contacted within 24 hours — and next quarter wins rise to 13.",
        ],
      },
      scenarios: [
        { situation: "Leads pile up in the first column.", action: "Check owners and follow-up dates; reassign leads of an overloaded RM." },
        { situation: "A source produces many leads but no wins.", action: "Look at the leads themselves — wrong audience, or poor follow-up? Cut spend or fix the process." },
        { situation: "An existing client asks about insurance.", action: "That is an opportunity on their client record, not a new lead." },
      ],
      steps: [
        "Open **Leads** for the board; drag a lead as it moves stage.",
        "On the Owner Dashboard, read **Lead funnel**, **Lead sources** and **Leads by RM**.",
        "Open **Reports → Lead funnel** for the detail by period and source.",
      ],
      mistakes: [
        { mistake: "Creating a lead for an existing client.", cost: "A duplicate person who fails at conversion on the PAN." },
        { mistake: "Measuring only the number of leads.", cost: "You buy more leads instead of fixing the follow-up that is losing them." },
      ],
      openIn: { href: "/dashboard/leads", label: "Open Leads" },
      quiz: [
        { q: "100 leads, 45 contacted, 22 meetings, 8 won. Where is the biggest leak?", options: ["Meetings to won", "New to contacted", "Contacted to meetings", "There is none"], answer: 1, why: "55 of 100 never got a first call — the largest single drop." },
        { q: "An existing client wants a new product. You create…", options: ["A new lead", "An opportunity on their client record", "A second client record", "Nothing"], answer: 1, why: "Leads are new people; an existing client's new product is an opportunity." },
        { q: "Why track lead sources?", options: ["To know where to spend time and money", "SEBI asks for it", "For birthday messages", "It does not matter"], answer: 0, why: "Sources convert at very different rates." },
      ],
    },
    {
      slug: "team-performance",
      title: "Team performance: targets, incentives and work",
      minutes: 5,
      video: { version: 3, seconds: 61 },
      hook: "Coach with facts — booked business, confirmed business and the work behind both.",
      what:
        "Each RM has targets (set in Settings → Targets) measured against **booked business**. Incentives are paid on business the **registrar confirmed**. The Team card, Team Scorecard and each RM's dashboard also show the work: overdue tasks, meetings, reviews done.",
      why: [
        "Targets on booked business show effort **the day it happens**. Incentives on confirmed business make sure the firm pays only for money that really arrived.",
        "Business without the work behind it is luck; work without business is a coaching need. You need **both views** to manage well.",
        "Overdue tasks are a **client-service number**, not admin. An RM with 40 overdue tasks has clients waiting.",
      ],
      example: {
        title: "The monthly one-on-one",
        body: [
          "Kavita is at 72% of her FY target by October — on track. But she has 31 overdue tasks and 12 reviews pending.",
          "Her branch head does not praise or scold. Together they clear the overdue list and block two afternoons a week for reviews. The business stays on track; the service gap closes.",
        ],
      },
      scenarios: [
        { situation: "An RM's booked business is high, but much of it is rejected later.", action: "Look at the rejections — often mandates or KYC. The RM needs to fix paperwork before booking." },
        { situation: "A new RM is behind target.", action: "Check activity first — meetings and proposals. If activity is good, results usually follow." },
        { situation: "Targets were never set.", action: "Cards say \"No target set\" — not 0%. Set annual targets so every dashboard can phase them." },
      ],
      steps: [
        "Set annual targets in **Settings → Targets**.",
        "Read the **Team** card on the Owner Dashboard and the **Team Scorecard**.",
        "Open an RM's row to see their own dashboard (their book, tasks and business).",
        "Hold a monthly one-on-one with each RM using those numbers.",
      ],
      mistakes: [
        { mistake: "Paying incentives on booked business.", cost: "You pay for business that the registrar later rejects." },
        { mistake: "Looking only at the business number.", cost: "Service gaps grow quietly until clients leave." },
      ],
      openIn: { href: "/dashboard/team/scorecard", label: "Open Team Scorecard" },
      quiz: [
        { q: "Incentives are paid on…", options: ["Booked business entries", "Business the registrar confirmed", "AUM growth", "Number of leads"], answer: 1, why: "Paying on confirmed business means paying only for money that arrived." },
        { q: "A card says \"No target set\". It means…", options: ["0% achieved", "No target has been entered", "The RM is new", "The target was met"], answer: 1, why: "A missing target is not zero achievement." },
        { q: "An RM is on target but has 31 overdue tasks. Your response?", options: ["Nothing — business is fine", "Coach on clearing overdue work; clients are waiting", "Cut their incentive", "Remove their clients"], answer: 1, why: "Overdue tasks are client service; good business does not excuse waiting clients." },
      ],
    },
    {
      slug: "revenue-and-costs",
      title: "Revenue and costs",
      minutes: 4,
      video: { version: 3, seconds: 56 },
      hook: "Know what the practice earns, what it spends, and what each crore of AUM costs to serve.",
      what:
        "Revenue is mainly **trail and upfront brokerage** from AMCs, plus insurance commission and other products. Costs are mostly **people** (salaries, incentives), then office and technology. **Brokerage Reconciliation** checks what the AMCs paid; **Practice Finances** holds the firm's own income and expenses.",
      why: [
        "Brokerage statements can be **wrong or incomplete**. Reconciling them against AUM catches missed payments.",
        "Cost per crore of AUM shows whether growth is **profitable**. Adding RMs faster than AUM grows lowers margins.",
        "The trail forecast tells you **what next year's income looks like** from today's book — before you commit to new hires.",
      ],
      example: {
        title: "Hiring the fourth RM",
        body: [
          "Trail forecast: ₹1.35 Cr next year. Current costs: ₹95 L. A new RM costs ₹9 L a year.",
          "The owner hires, but with a clear plan: the RM takes over 300 smaller clients from the senior RMs, freeing them to grow larger families.",
        ],
      },
      scenarios: [
        { situation: "Brokerage for one AMC dropped sharply this month.", action: "Run Brokerage Reconciliation: was AUM moved, or is the AMC's statement short?" },
        { situation: "Costs rise faster than trail.", action: "Look at cost per crore and at RM productivity before cutting service." },
        { situation: "You plan a new branch.", action: "Use the trail forecast and branch numbers to see when it can pay for itself." },
      ],
      steps: [
        "Open **Reports → Trail Forecast** for expected income.",
        "Open **Brokerage Reconciliation** (Data & Admin) to check AMC payments.",
        "Record income and expenses in **Practice Finances**.",
        "Read the **Brokerage** card on the Owner Dashboard monthly.",
      ],
      mistakes: [
        { mistake: "Never reconciling brokerage.", cost: "Short payments go unnoticed for months." },
        { mistake: "Hiring on last year's market gains.", cost: "A correction turns the new cost into a loss." },
      ],
      openIn: { href: "/dashboard/finances", label: "Open Practice Finances" },
      quiz: [
        { q: "Why reconcile brokerage?", options: ["SEBI requires a monthly filing", "AMC statements can be short or wrong", "To calculate SIPs", "It is not needed"], answer: 1, why: "Reconciliation catches missed or wrong payments." },
        { q: "What tells you next year's likely trail from today's book?", options: ["Lead funnel", "Trail Forecast", "Attendance", "Client mix"], answer: 1, why: "The trail forecast projects income from current AUM." },
        { q: "Cost per crore of AUM rising means…", options: ["Growth is becoming less profitable", "The market rose", "More SIPs", "Nothing"], answer: 0, why: "Costs are growing faster than the assets that pay for them." },
      ],
    },
    {
      slug: "compliance-health",
      title: "Compliance health",
      minutes: 5,
      video: { version: 3, seconds: 73 },
      hook: "Your ARN is the business. Compliance gaps are how you lose it.",
      what:
        "Compliance for an MFD covers **valid ARN and EUINs**, client **KYC**, **nominations**, suitability (a risk profile before advice), **complaints handled on time**, and records kept for audit (AMFI due-diligence, SEBI). The Owner Dashboard shows **Compliance gaps**, **Expiries** and **Complaints**; DDQ readiness scores the firm.",
      why: [
        "AMCs and AMFI review distributors. **Missing KYC, suitability records or complaint handling** can mean penalties, suspended commissions or a cancelled ARN.",
        "SEBI requires every individual folio to have a **nominee or a recorded opt-out**. Without one, families face a painful transmission process at the worst time.",
        "A risk profile **signed by the client** is your defence when an investment goes wrong. Advice without one is the classic mis-selling complaint.",
      ],
      example: {
        title: "The audit visit",
        body: [
          "An AMC's due-diligence team asks Demo Wealth Advisors for complaint records, EUIN validity and five random client files with risk profiles.",
          "Because everything lives in the CRM — the complaint register, legal registrations, signed risk profiles and documents — the owner prints them in an afternoon instead of searching for a week.",
        ],
      },
      scenarios: [
        { situation: "An RM's EUIN expires next month.", action: "Renew it now; the Expiries card shows it in advance. A lapsed EUIN means business under that code is not valid." },
        { situation: "Clients without a nominee.", action: "Open the Nomination Tracker and give each RM their list; collect nominations at the next contact." },
        { situation: "A complaint is two weeks old.", action: "Complaints run on a 21-day clock in the CRM. Escalate now; record every step." },
      ],
      steps: [
        "Read **Compliance gaps**, **Expiries** and **Complaints** on the Owner Dashboard.",
        "Open **Compliance & DDQ readiness** (Ctrl + K) for the firm's score and what is missing.",
        "Use **Reports → Nomination Tracker** and **KYC tracker** for client gaps.",
        "Keep **Legal registrations** (ARN, EUINs) current.",
      ],
      mistakes: [
        { mistake: "Advising before a confirmed risk profile.", cost: "No defence if the client later says the product was unsuitable." },
        { mistake: "Handling complaints on WhatsApp only.", cost: "No record, no timeline — and no proof you resolved it." },
      ],
      openIn: { href: "/dashboard/compliance", label: "Open DDQ readiness" },
      quiz: [
        { q: "What protects you if a client later says advice was unsuitable?", options: ["A WhatsApp chat", "A risk profile confirmed by the client before the advice", "The AMC's factsheet", "Nothing"], answer: 1, why: "A signed risk profile shows suitability was assessed first." },
        { q: "An RM's EUIN lapses. The risk?", options: ["None", "Business under that EUIN is not valid", "The client's KYC lapses", "NAVs change"], answer: 1, why: "Transactions need a valid EUIN; renew before it expires." },
        { q: "A folio without a nominee or opt-out…", options: ["Is fine", "Falls short of SEBI's requirement and makes transmission hard for the family", "Earns more trail", "Is blocked immediately"], answer: 1, why: "SEBI requires a nominee or a recorded opt-out for individual folios." },
        { q: "How long is the CRM's complaint clock?", options: ["7 days", "21 days", "90 days", "No limit"], answer: 1, why: "Complaints get a 21-day SLA, in line with SEBI's resolution timelines." },
      ],
    },
    {
      slug: "review-ritual",
      title: "Your weekly and monthly review ritual",
      minutes: 4,
      video: { version: 3, seconds: 60 },
      hook: "Twenty minutes on Monday and an hour at month-end keep the whole practice on course.",
      what:
        "A fixed routine for reading the numbers: a **weekly** look at what needs action, a **monthly** look at business and the team, and a **yearly** look at strategy. The dashboards are built for exactly this order.",
      why: [
        "Numbers read once a quarter arrive **too late to act**. A SIP rejection from week one is a stopped SIP by week twelve.",
        "A routine makes reviews **about the business, not the mood**: the same cards, the same questions, every time.",
        "The team learns that **the owner reads the numbers** — which is the strongest reason for them to keep the CRM up to date.",
      ],
      example: {
        title: "The owner's calendar",
        body: [
          "Every Monday, 9:30 to 9:50: Needs attention, tasks overdue by RM, SIP rejections, complaints.",
          "First working day of the month, one hour: net business vs target by RM, net SIP, new clients, lead funnel, brokerage received.",
          "April each year: FY scorecard, concentration, cost per crore, targets for the new year.",
        ],
      },
      scenarios: [
        { situation: "You missed two weekly reviews.", action: "Do not try to catch up on everything; read this week's attention list and restart the habit." },
        { situation: "The numbers look wrong.", action: "Click through to the list behind the card. If the data is wrong, fix the data (or the import) — not the number." },
        { situation: "A branch head wants the same routine.", action: "Their Branch Head Dashboard follows the same order for their branch." },
      ],
      steps: [
        "Create a recurring calendar block for the weekly and monthly reviews.",
        "Weekly: Owner Dashboard → **Needs attention**, **Tasks due**, SIP rejections, **Complaints**.",
        "Monthly: KPI row for **Last month**, Team card, **Lead funnel**, **Brokerage**.",
        "Yearly: set the period to the FY; review targets in Settings → Targets.",
      ],
      mistakes: [
        { mistake: "Reviewing only when something goes wrong.", cost: "By then it has been wrong for months." },
        { mistake: "Discussing numbers without opening the list behind them.", cost: "Debates about whether the number is right instead of what to do." },
      ],
      openIn: { href: "/dashboard", label: "Open the Owner Dashboard" },
      quiz: [
        { q: "Which belongs in the weekly review?", options: ["FY strategy", "Needs attention, overdue tasks, SIP rejections, complaints", "Cost per crore", "Next year's targets"], answer: 1, why: "Weekly is for action items that cannot wait a month." },
        { q: "A number looks wrong. What do you do?", options: ["Ignore it", "Open the list behind it and fix the underlying data", "Edit the number", "Stop using dashboards"], answer: 1, why: "Every card opens the rows it counts; the fix is in the data." },
        { q: "Why does the owner's routine matter to the team?", options: ["It doesn't", "When the owner reads the numbers, the team keeps the CRM accurate", "It lowers costs directly", "SEBI requires it"], answer: 1, why: "People maintain what they know is being read." },
      ],
    },
  ],
};
