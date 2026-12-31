import type { Track } from "../types";

/** Track — Branch Head: run a branch from one screen — its book, its people, its targets and its exceptions. */
export const BRANCH_HEAD: Track = {
  key: "branch-head",
  title: "Branch Head",
  audience: "Branch heads",
  roles: ["branch_head"],
  summary: "Run a branch from one screen: its book, its people, its targets and its exceptions.",
  icon: "Building2",
  lessons: [
    {
      slug: "branch-dashboard",
      title: "The Branch Head dashboard",
      minutes: 3,
      video: { version: 1, seconds: 55 },
      hook: "Your whole branch on one page.",
      what:
        "The **Branch Head Dashboard** opens by default for a branch head and shows only your branch: **Branch business** against target, the **SIP exception centre**, **Task management**, service requests, meetings, reviews, proposals, leads, the client book and data quality.",
      why: [
        "Exceptions come first, so a bounced SIP or an overdue task is seen the same morning.",
        "Every figure is your branch only — you never have to filter out other branches.",
        "Every number opens the list behind it, down to the client.",
      ],
      example: {
        title: "Monday, 9 am",
        body: [
          "Vikram opens the dashboard: AUM at 81% of target, two SIP rejections not yet recovered, and a redemption four days overdue. He calls the RM about the SIPs and asks Operations about the redemption before the branch meeting.",
        ],
      },
      scenarios: [
        { situation: "A SIP shows in the SIP exception centre without remarks.", action: "Ask the RM to call the client and record the outcome today." },
        { situation: "Oldest pending shows work several days late.", action: "Find out who it is with and why — then fix or reassign it." },
      ],
      steps: [
        "Open **Dashboard** — the Branch Head Dashboard opens for your branch.",
        "Read **Branch business**: each figure against its target.",
        "Check the **SIP exception centre** and **Task management → Oldest pending**.",
      ],
      tip: "Read the page top to bottom every morning: exceptions and overdue work first, then targets.",
      mistakes: [
        { mistake: "Looking only at AUM.", cost: "AUM moves with the market; the bounced SIPs and late tasks below it are what the branch can fix today." },
      ],
      openIn: { href: "/dashboard", label: "Open Dashboard" },
      terms: [
        { term: "Branch business", meaning: "The branch's AUM, SIP book, net business and new clients, each against its target." },
        { term: "SIP exception", meaning: "A SIP debit that bounced, and whether it has been recovered." },
        { term: "Oldest pending", meaning: "Open work listed by how long it has been late." },
      ],
      quiz: [
        { q: "Which dashboard opens for a branch head?", options: ["Branch Head Dashboard", "Owner Dashboard", "Claims Dashboard", "None"], answer: 0, why: "It is the branch head's default, locked to their branch." },
        { q: "What should you read first each morning?", options: ["Exceptions and overdue work", "Last year's AUM", "Settings", "Reports catalogue"], answer: 0, why: "Exceptions are what the branch can act on today." },
        { q: "Where do bounced SIPs show?", options: ["SIP exception centre", "Lead funnel", "Insurance snapshot", "FY scorecard"], answer: 0, why: "The SIP exception centre lists every bounced debit and its recovery." },
      ],
    },
    {
      slug: "team-review",
      title: "Team review and one-on-ones",
      minutes: 3,
      video: { version: 1, seconds: 56 },
      hook: "Review each RM on their own numbers.",
      what:
        "Pick an RM in the **All branch** picker at the top and the whole dashboard becomes that person's **one-on-one view**: their business, tasks, reviews, leads and clients. **Task management → By person** compares everyone side by side.",
      why: [
        "A one-on-one on the RM's own screen is about facts, not memory.",
        "By person shows who is overloaded and who is falling behind.",
        "The same view works for every RM, so reviews are fair and consistent.",
      ],
      example: {
        title: "Friday one-on-one",
        body: [
          "Vikram picks Pooja Shah: four overdue tasks and two clients owed a review. They agree dates for both reviews and Pooja closes two tasks before lunch.",
        ],
      },
      scenarios: [
        { situation: "One RM has far more overdue tasks than the rest.", action: "Open their one-on-one view and agree what to close or hand over." },
        { situation: "An RM's clients are overdue for review.", action: "Use Client review management in their view to fix the dates together." },
      ],
      steps: [
        "Check **Task management → By person** for the whole team.",
        "Pick an RM in the **All branch** picker to open their one-on-one view.",
        "Go through their tasks, reviews and leads, then choose **All branch** again.",
      ],
      tip: "Give every RM fifteen minutes a week on their own screen: overdue tasks, reviews due and leads.",
      mistakes: [
        { mistake: "Reviewing the team only as a branch total.", cost: "A branch total hides the one RM who needs help." },
      ],
      openIn: { href: "/dashboard", label: "Open Dashboard" },
      terms: [
        { term: "One-on-one view", meaning: "The branch dashboard narrowed to one RM's book and work." },
        { term: "By person", meaning: "The task table with one row for each member of the branch." },
        { term: "Review due", meaning: "A client whose periodic review date has come or passed." },
      ],
      quiz: [
        { q: "How do you open one RM's view?", options: ["Pick them in the All branch picker", "Log in as them", "Export a report", "Change Settings"], answer: 0, why: "The picker narrows the same dashboard to that RM." },
        { q: "Which table compares every person's tasks?", options: ["By person", "FY scorecard", "Lead funnel", "Insurer-wise"], answer: 0, why: "By person has one row per team member." },
        { q: "How often should each RM get a one-on-one?", options: ["Every week", "Once a year", "Never", "Only when targets are missed"], answer: 0, why: "A short weekly review keeps problems small." },
      ],
    },
    {
      slug: "approvals-escalations",
      title: "Approvals and escalations",
      minutes: 3,
      video: { version: 1, seconds: 52 },
      hook: "Clear what is waiting on you, the same day.",
      what:
        "Escalations reach the branch head in two places on the dashboard: **Service request health → Complaints overdue** and **Task management → Oldest pending**. Team approvals, such as leave, are under **Team → Leave**, where **Pending** requests can be approved or rejected.",
      why: [
        "An overdue complaint is a client already waiting too long.",
        "Late work sits with a person — the list says who and for how long.",
        "A quick decision on leave lets the team plan cover for clients.",
      ],
      example: {
        title: "An overdue complaint",
        body: [
          "A client's complaint about a late bank change is past its date. Vikram sees it under Complaints overdue, calls Operations, and it is settled that afternoon. He then approves Pooja's two days of leave and asks Ravi to cover her meetings.",
        ],
      },
      scenarios: [
        { situation: "A complaint is overdue.", action: "Find who has it, unblock it today and tell the client." },
        { situation: "A leave request is pending.", action: "Check the dates against meetings, then approve or reject the same day." },
      ],
      steps: [
        "On the dashboard, read **Complaints overdue** and **Oldest pending**.",
        "Open **Team → Leave** from the sidebar.",
        "Under **Pending**, **Approve** or **Reject** each request.",
      ],
      tip: "Settle approvals and escalations the same day, and speak to the RM about anything stuck in your branch.",
      mistakes: [
        { mistake: "Leaving leave requests pending for days.", cost: "The team cannot plan cover, and client meetings get missed." },
      ],
      openIn: { href: "/dashboard/leave-applications", label: "Open Leave" },
      terms: [
        { term: "Overdue", meaning: "Work not finished by its due date." },
        { term: "Escalation", meaning: "Late work brought to a manager's attention." },
        { term: "Pending", meaning: "A request waiting for your decision." },
      ],
      quiz: [
        { q: "Where do overdue complaints show?", options: ["Service request health → Complaints overdue", "Lead funnel", "AUM tile", "Insurance snapshot"], answer: 0, why: "The table lists complaints past their resolve-by date." },
        { q: "Where do you approve leave?", options: ["Team → Leave", "Reports", "Settings → Branding", "Clients"], answer: 0, why: "Leave requests wait under Pending on the Leave page." },
        { q: "When should a pending approval be decided?", options: ["The same day", "At month end", "When the person reminds you", "Never"], answer: 0, why: "Quick decisions let the team plan." },
      ],
    },
    {
      slug: "branch-targets",
      title: "Branch targets and phasing",
      minutes: 3,
      video: { version: 1, seconds: 46 },
      hook: "Know the gap while there is time to close it.",
      what:
        "**Branch target vs achievement** shows each target, the actual and the gap for **MTD**, **QTD** or **FYTD**. The **FY scorecard** at the bottom shows the annual target, the actual so far and what was **expected by today**. Targets are set by the owner in **Settings → Targets**.",
      why: [
        "The gap tells you how much is left, not just how much is done.",
        "Expected by today shows whether the branch is on pace.",
        "AUM and SIP book are balances held to the annual target; flows are phased.",
      ],
      example: {
        title: "Mid-quarter check",
        body: [
          "On QTD, net business is at 55% with half the quarter gone. Vikram sees most of the gap is one RM's and plans two client meetings with them this week.",
        ],
      },
      scenarios: [
        { situation: "A target reads \"Not set\".", action: "Ask the owner to set it in Settings → Targets." },
        { situation: "The branch is behind expected by today.", action: "Find which RM carries the gap and plan with them that week." },
      ],
      steps: [
        "Open **Branch target vs achievement** on the dashboard.",
        "Switch between **MTD**, **QTD** and **FYTD**.",
        "Read the **FY scorecard**: target, actual and expected by today.",
      ],
      tip: "Check the gap every week, not at month end, and plan with the RM whose gap is largest that same week.",
      mistakes: [
        { mistake: "Looking at the target only at month end.", cost: "By then there are no days left to close the gap." },
      ],
      openIn: { href: "/dashboard", label: "Open Dashboard" },
      terms: [
        { term: "MTD / QTD / FYTD", meaning: "Month, quarter or financial year to date." },
        { term: "Gap", meaning: "Target minus actual — what is still to be done." },
        { term: "Phasing", meaning: "How an annual target is spread across the year." },
      ],
      quiz: [
        { q: "Who sets branch targets?", options: ["The owner, in Settings → Targets", "Each RM", "The client", "Nobody"], answer: 0, why: "Targets are set centrally by the owner." },
        { q: "What does \"expected by today\" tell you?", options: ["Whether the branch is on pace", "Last year's figure", "The client count", "The SIP rejection count"], answer: 0, why: "It pro-rates the annual target to today." },
        { q: "How often should you check the gap?", options: ["Every week", "Once a year", "Only at audit", "Never"], answer: 0, why: "Weekly checks leave time to act." },
      ],
    },
    {
      slug: "branch-reports",
      title: "Branch reports",
      minutes: 2,
      video: { version: 1, seconds: 45 },
      hook: "The numbers for your branch review, ready to share.",
      what:
        "**Insights → Reports** holds the firm's reports, grouped and searchable. **Team & Branch** and **Branch & RM Business** compare RMs side by side; a report opens for your branch, and **Export CSV** downloads it.",
      why: [
        "A review grounded in a report is about facts, not impressions.",
        "RM-wise reports show who carries the branch and who needs help.",
        "Export makes it easy to share before a meeting.",
      ],
      example: {
        title: "Monthly branch review",
        body: [
          "Before the review, Vikram opens RM-wise Business, exports it and shares it with the team, so the meeting starts from the same numbers.",
        ],
      },
      scenarios: [
        { situation: "You need each RM's AUM and SIP book.", action: "Open RM-wise Business." },
        { situation: "You need SIP numbers by RM.", action: "Open SIP — Branch & RM-wise under Branch & RM Business." },
      ],
      steps: [
        "Open **Insights → Reports** from the sidebar.",
        "Search, for example **RM-wise**, and open **RM-wise Business**.",
        "Use **Export CSV** to share it.",
      ],
      tip: "Open these reports before every monthly review, so the discussion is about numbers, not guesses.",
      mistakes: [
        { mistake: "Building the same report by hand in Excel each month.", cost: "Hours lost, and the figures drift from the CRM." },
      ],
      openIn: { href: "/dashboard/reports", label: "Open Reports" },
      terms: [
        { term: "RM-wise", meaning: "One row for each relationship manager." },
        { term: "Export CSV", meaning: "Download the report as a spreadsheet file." },
        { term: "Branch & RM Business", meaning: "Monthly reports of business by branch and RM." },
      ],
      quiz: [
        { q: "Where are reports?", options: ["Insights → Reports", "Work → Tasks", "Settings", "Clients"], answer: 0, why: "All reports are under Insights → Reports." },
        { q: "Which report shows each RM's AUM and SIP book?", options: ["RM-wise Business", "Complaint register", "Goal planning", "Leave"], answer: 0, why: "RM-wise Business has one row per RM." },
        { q: "How do you share a report as a file?", options: ["Export CSV", "Screenshot only", "Retype it", "You cannot"], answer: 0, why: "Export CSV downloads the rows." },
      ],
    },
  ],
};
