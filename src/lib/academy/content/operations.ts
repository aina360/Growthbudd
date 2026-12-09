import type { Track } from "../types";

/** Track — Operations / back office: the queue, SLAs, registrar data and the checks that keep every number true. */
export const OPERATIONS: Track = {
  key: "operations",
  title: "Operations / Back office",
  audience: "Operations, back office and service",
  roles: ["back_office", "ops", "service_team"],
  summary: "The queue, SLAs, registrar data and reconciliations that keep every number in the CRM true.",
  icon: "Cog",
  lessons: [
    {
      slug: "ops-dashboard",
      title: "The Operations dashboard",
      minutes: 3,
      video: { version: 1, seconds: 53 },
      hook: "Where Operations starts every morning.",
      what:
        "The **Operations Dashboard** is the back office's control room: SLA breaches, work due today, high-value pending, SIP rejections and service requests on one screen, with tabs for **Queue**, **SLA & escalations**, **Team load**, **Rejections** and **Compliance**.",
      why: [
        "Every request the RMs raise lands here, so nothing waits unseen.",
        "**SLA breached** and **Due today** tell you what to do first.",
        "**Team load** shows who is overloaded before work starts slipping.",
      ],
      example: {
        title: "9:15 am stand-up",
        body: [
          "Sneha opens the dashboard: 2 SLA breaches, 2 due today. She clears the overdue redemption first, then moves a switch to a colleague with a lighter load.",
        ],
      },
      scenarios: [
        { situation: "SLA breached shows a number.", action: "Open it first, finish it or record why it is stuck." },
        { situation: "One person has twice the pending work.", action: "Reassign from Team load before the day starts." },
      ],
      steps: [
        "Click the dashboard's name and choose **Operations Dashboard**.",
        "Read **Morning stand-up**: SLA breached, due today, high-value, SIP rejections.",
        "Use **SLA & escalations** and **Team load** to plan the day.",
      ],
      tip: "Give the morning stand-up ten minutes every day: SLA breaches first, then today's due, then the rest.",
      mistakes: [
        { mistake: "Working the queue oldest-created first.", cost: "A request due today slips while an old low-priority one gets done." },
      ],
      openIn: { href: "/dashboard", label: "Open Dashboard" },
      terms: [
        { term: "SLA", meaning: "Service-level agreement \u2014 the time within which a request must be done." },
        { term: "Escalation", meaning: "Moving late work up to a manager's attention." },
        { term: "Back office", meaning: "The team that processes transactions and service work." },
      ],
      quiz: [
        { q: "What should you open first in the morning?", options: ["SLA breached work", "Completed tasks", "Reports", "Settings"], answer: 0, why: "Breached work is already late — it comes first." },
        { q: "Which tab shows who has too much pending?", options: ["Team load", "Compliance", "Rejections", "Queue"], answer: 0, why: "Team load shows pending work per person." },
        { q: "Where do RM requests for Operations show up?", options: ["On the Operations Dashboard", "Only in email", "Nowhere", "In Settings"], answer: 0, why: "Every ops request is a task, and the dashboard reads them all." },
      ],
    },
    {
      slug: "tasks-sla",
      title: "Tasks, SLAs and the escalation ladder",
      minutes: 3,
      video: { version: 1, seconds: 58 },
      hook: "Every request is a task with a clock.",
      what:
        "In the CRM every Operations request — a purchase, redemption, SIP, bank change — is a **task** with a due date and an **SLA due date**. **Work → Tasks** lists them; a task's page holds the client, status, comments and files.",
      why: [
        "The SLA due date is the promise made to the client.",
        "Status and comments let the RM see progress without calling you.",
        "Overdue work escalates to the manager, so stuck work is never hidden.",
      ],
      example: {
        title: "A stuck redemption",
        body: [
          "A ₹75,000 redemption is waiting on the client's bank proof. Sneha writes that in a comment and keeps the task open; the RM sees it and calls the client the same morning.",
        ],
      },
      scenarios: [
        { situation: "Work is waiting on the client or the AMC.", action: "Comment the reason the same day; don't let it go silently overdue." },
        { situation: "The work is done.", action: "Mark it Completed and save — the RM and the dashboard update at once." },
      ],
      steps: [
        "Open **Work → Tasks** and click **Overdue**.",
        "Click a task to open it; check the **SLA Due Date**.",
        "Change the status (In progress → Completed) and click **Save Changes**; add a comment if stuck.",
      ],
      tip: "Update every task the same day. Overdue work escalates to the manager, so flag stuck work early, with the reason.",
      mistakes: [
        { mistake: "Finishing the work but not closing the task.", cost: "It shows as overdue and escalates for nothing." },
      ],
      openIn: { href: "/dashboard/tasks", label: "Open Tasks" },
      terms: [
        { term: "Task", meaning: "One piece of work with an owner, a due date and a status." },
        { term: "SLA due date", meaning: "The deadline promised for a request." },
        { term: "Escalation ladder", meaning: "The steps by which overdue work reaches the manager." },
      ],
      quiz: [
        { q: "What does the SLA due date mean?", options: ["When the work must be done", "When the task was created", "The client's birthday", "Nothing"], answer: 0, why: "It is the deadline promised for the request." },
        { q: "Work is stuck on the client's documents. What do you do?", options: ["Comment the reason the same day", "Leave it", "Delete the task", "Mark it completed"], answer: 0, why: "A visible reason lets the RM act." },
        { q: "What happens to overdue work?", options: ["It escalates to the manager", "It disappears", "It closes itself", "Nothing"], answer: 0, why: "The escalation ladder brings late work to the manager." },
      ],
    },
    {
      slug: "service-requests",
      title: "Service requests and complaints",
      minutes: 3,
      video: { version: 1, seconds: 67 },
      hook: "From the client's request to a closed ticket.",
      what:
        "**Work → Service Requests** holds every client request and complaint as a numbered ticket with status, priority, an owner and an SLA. A ticket's page records the first response, notes and the resolution.",
      why: [
        "A ticket number gives the client and the firm one reference.",
        "The first-response and resolution times are what regulators ask about.",
        "Resolution notes become the complaint register's record.",
      ],
      example: {
        title: "A capital-gains statement",
        body: [
          "Hardik asks for his capital-gains report. Ops opens SR-2026-00003, marks the first response the same day, sends the report, writes the note and resolves it.",
        ],
      },
      scenarios: [
        { situation: "The client hasn't sent what you need.", action: "Set the status to Waiting on client, so the SLA view is honest." },
        { situation: "It is a complaint.", action: "Treat it as urgent: first response today, closed within 21 days." },
      ],
      steps: [
        "Open **Work → Service Requests** and read the status tabs.",
        "Click a ticket; check who it is **Assigned to**.",
        "Click **Mark first response**; when done, write **Resolution notes** and **Resolve**.",
        "Create a new one with **New request**.",
      ],
      tip: "Reply to the client the same day. A complaint must close within 21 days, with clear resolution notes.",
      mistakes: [
        { mistake: "Resolving without notes.", cost: "The complaint register has no record of what was done." },
      ],
      openIn: { href: "/dashboard/service-requests", label: "Open Service Requests" },
      terms: [
        { term: "Ticket", meaning: "A numbered service request, from first contact to resolution." },
        { term: "First response", meaning: "The first reply the client gets on their request." },
        { term: "Complaint register", meaning: "The record of every complaint and how it was resolved." },
      ],
      quiz: [
        { q: "When should the first response go out?", options: ["The same day", "After a week", "Only when resolved", "Never"], answer: 0, why: "A same-day reply is the standard." },
        { q: "Within how many days must a complaint close?", options: ["21", "60", "90", "365"], answer: 0, why: "The CRM's complaint SLA is 21 days." },
        { q: "The client hasn't sent a document. Which status?", options: ["Waiting on client", "Closed", "Escalated", "Resolved"], answer: 0, why: "It shows the ticket is waiting on the client, not on you." },
      ],
    },
    {
      slug: "business-entries",
      title: "Business entries and the RTA match",
      minutes: 3,
      video: { version: 1, seconds: 58 },
      hook: "Booked business, checked against the registrar.",
      what:
        "RMs book business in **Business → Business Entries** the day it happens. A few days later the registrar's feed reports what really happened, and every mutual-fund line gets an RTA outcome: **Confirmed by RTA**, **Rejected by RTA**, **Amount differs** or **Not found in RTA**.",
      why: [
        "Targets count booked business; the RTA check keeps it honest.",
        "A rejection found early can still be fixed with the client.",
        "Not found appears only after a fair wait — 7 days for a lumpsum, 45 for a SIP.",
      ],
      example: {
        title: "A rejected purchase",
        body: [
          "A ₹1 lakh purchase shows Rejected by RTA — the payment failed. Ops tells the RM that morning; the client pays again the same week.",
        ],
      },
      scenarios: [
        { situation: "Rejected by RTA.", action: "Tell the RM the same day with the reason." },
        { situation: "Amount differs.", action: "Check the entry against the transaction; correct whichever is wrong." },
      ],
      steps: [
        "Open **Business → Business Entries**.",
        "Read each entry's RTA outcome: **Confirmed**, **Rejected**, **Not found**.",
        "Pass rejected and not-found entries to the RM.",
      ],
      tip: "Check Rejected and Not found entries every morning and tell the RM the reason, so the client is called the same week.",
      mistakes: [
        { mistake: "Reading 'Awaiting RTA' as a problem.", cost: "The registrar simply hasn't reported yet — chasing it wastes time." },
      ],
      openIn: { href: "/dashboard/business-entries", label: "Open Business Entries" },
      terms: [
        { term: "Business entry", meaning: "Business an RM books the day it happens." },
        { term: "RTA", meaning: "Registrar and Transfer Agent \u2014 CAMS or KFintech, who process MF transactions." },
        { term: "Feed", meaning: "The file of processed transactions the registrar sends." },
      ],
      quiz: [
        { q: "What does 'Confirmed by RTA' mean?", options: ["The registrar processed it", "The RM booked it", "The client asked", "It failed"], answer: 0, why: "Confirmation comes from the registrar's feed." },
        { q: "How long before a SIP can be 'Not found'?", options: ["45 days", "1 day", "7 days", "1 year"], answer: 0, why: "A first SIP debit can be a month away." },
        { q: "A line is Rejected by RTA. What do you do?", options: ["Tell the RM the same day", "Delete the entry", "Ignore it", "Wait a month"], answer: 0, why: "Early action can still save the business." },
      ],
    },
    {
      slug: "rta-imports",
      title: "RTA file imports and the mailback inbox",
      minutes: 3,
      video: { version: 1, seconds: 64 },
      hook: "Registrar files in, every number up to date.",
      what:
        "**Data & Admin → RTA File Imports** is where CAMS and KFintech files come in. Mailback files arrive by themselves under **Files received by mail**; anything else goes in with **Upload file**. The page says what is stale and what the imports built.",
      why: [
        "AUM, SIP book, transactions and rejections all come from these files.",
        "A missing file means every dashboard is a day behind.",
        "The totals check catches a bad file before anyone relies on it.",
      ],
      example: {
        title: "A missed feed",
        body: [
          "What to do next says the KFintech transaction feed is two days old. Ops requests the mailback, it arrives by mail and imports itself within the hour.",
        ],
      },
      scenarios: [
        { situation: "A file type is marked stale.", action: "Request it from the registrar that day." },
        { situation: "You have a file on your computer.", action: "Use Upload file — the CRM recognises the type." },
      ],
      steps: [
        "Open **Data & Admin → RTA File Imports**.",
        "Read **What to do next**.",
        "Check **Files received by mail**, or click **Sync Mailbox Now**; upload others with **Upload file**.",
        "Match **What these imports built** with the registrar's totals.",
      ],
      tip: "Check the daily transaction feed first thing each morning. If a file hasn't arrived for two days, ask the registrar the same day.",
      mistakes: [
        { mistake: "Uploading the same file twice to 'be safe'.", cost: "Nothing is gained — and it hides whether today's file really came." },
      ],
      openIn: { href: "/dashboard/rta-imports", label: "Open RTA File Imports" },
      terms: [
        { term: "RTA", meaning: "Registrar and Transfer Agent \u2014 CAMS or KFintech." },
        { term: "Mailback", meaning: "A report the registrar emails on request or on a schedule." },
        { term: "Daily feed", meaning: "The registrar's file of the previous day's transactions." },
      ],
      quiz: [
        { q: "Where do mailback files appear?", options: ["Files received by mail", "Trash", "Tasks", "Reports"], answer: 0, why: "Mailback files import themselves there." },
        { q: "A file hasn't come for two days. What do you do?", options: ["Ask the registrar the same day", "Wait a month", "Type the data by hand", "Ignore it"], answer: 0, why: "Every dashboard depends on fresh files." },
        { q: "What do you compare the imports with?", options: ["The registrar's totals", "Last year's budget", "Nothing", "A guess"], answer: 0, why: "Totals catch a bad or partial file." },
      ],
    },
    {
      slug: "kyc-documents",
      title: "KYC and documents",
      minutes: 2,
      video: { version: 1, seconds: 49 },
      hook: "Every document filed once, found in seconds.",
      what:
        "**Compliance → Documents** holds the firm's documents, searchable by name and category; **Upload document** adds one. A client's own KYC status and papers are on their page, under **KYC & Profile**.",
      why: [
        "Audits ask for documents — finding them fast is half the audit.",
        "Incomplete KYC blocks transactions, so it must be seen early.",
        "One place means no copies scattered across email and desktops.",
      ],
      example: {
        title: "An address change",
        body: [
          "Anita's new address proof arrives. Ops uploads it to her record under KYC, and her bank-change request can proceed.",
        ],
      },
      scenarios: [
        { situation: "A client's KYC is incomplete.", action: "Send the document-collection link from their page the same day." },
        { situation: "You can't find a document.", action: "Search by name, then filter by category." },
      ],
      steps: [
        "Open **Compliance → Documents**; search or filter by category.",
        "Add a file with **Upload document**, choosing the client and category.",
        "For one client's KYC, open their page → **KYC & Profile**.",
      ],
      tip: "Give every document a clear name and the right category. If KYC is incomplete, send the client a document link the same day.",
      mistakes: [
        { mistake: "Keeping KYC copies in personal email.", cost: "A privacy risk, and nobody else can find them." },
      ],
      openIn: { href: "/dashboard/documents", label: "Open Documents" },
      terms: [
        { term: "KYC", meaning: "Know Your Customer \u2014 the identity and address checks every investor must complete." },
        { term: "Address proof", meaning: "A document showing where the client lives, needed for KYC." },
      ],
      quiz: [
        { q: "Where is one client's KYC status?", options: ["Their page → KYC & Profile", "Reports", "Settings", "Trash"], answer: 0, why: "Each client's KYC lives on their record." },
        { q: "What makes documents easy to find later?", options: ["A clear name and the right category", "A random name", "Email folders", "Nothing"], answer: 0, why: "Search and filters rely on both." },
        { q: "KYC is incomplete. When do you ask the client?", options: ["The same day", "Next year", "Only at audit", "Never"], answer: 0, why: "It blocks transactions until done." },
      ],
    },
    {
      slug: "sip-rejections",
      title: "Processing SIP rejections",
      minutes: 3,
      video: { version: 1, seconds: 56 },
      hook: "Recover the SIP before it stops.",
      what:
        "**Business → SIP Book → Rejections** lists every bounced SIP debit from the registrar's report, grouped by reason — mandate expired, insufficient balance, technical — with the next step for each. Each row has **Email**, **Auto-Recover** and **Add remark**.",
      why: [
        "Repeated bounces can stop a SIP for good.",
        "The reason decides the fix: a new mandate, a balance nudge or just a retry.",
        "**Recovery aging** shows which rejections have been open too long.",
      ],
      example: {
        title: "An expired mandate",
        body: [
          "Aarav's SIP bounced because his NACH mandate expired. Ops sends the new mandate form the same day; the next instalment goes through.",
        ],
      },
      scenarios: [
        { situation: "Mandate expired.", action: "Register a new NACH mandate this week." },
        { situation: "Insufficient balance.", action: "Remind the client before the next debit date." },
      ],
      steps: [
        "Open **Business → SIP Book** and the **Rejections** tab.",
        "Read **Why SIPs are bouncing** for each reason's next step.",
        "Act on each row — **Email**, **Auto-Recover** — and **Add remark**.",
        "Check **Recovery aging** for old items.",
      ],
      tip: "Talk to the client within two days of a rejection. If the mandate expired, register a new NACH the same week.",
      mistakes: [
        { mistake: "Calling without writing a remark.", cost: "The next person calls the client again about the same thing." },
      ],
      openIn: { href: "/dashboard/sip-rejections", label: "Open SIP Rejections" },
      terms: [
        { term: "SIP rejection", meaning: "A SIP instalment the bank or registrar could not debit." },
        { term: "NACH mandate", meaning: "The bank's standing permission to debit a SIP automatically." },
        { term: "Auto-recover", meaning: "Retrying the failed instalment without a new request." },
      ],
      quiz: [
        { q: "A SIP bounced because the mandate expired. The fix?", options: ["A new NACH mandate", "Delete the SIP", "Wait a year", "Nothing"], answer: 0, why: "No valid mandate, no debit." },
        { q: "How soon should you contact the client?", options: ["Within two days", "After three bounces", "Next quarter", "Never"], answer: 0, why: "Quick contact saves the SIP." },
        { q: "What does Recovery aging show?", options: ["How long each rejection has been open", "The client's age", "Scheme returns", "Branch targets"], answer: 0, why: "Old open items need attention first." },
      ],
    },
    {
      slug: "reconciliation",
      title: "Holdings and brokerage reconciliation",
      minutes: 3,
      video: { version: 1, seconds: 57 },
      hook: "The CRM's numbers, matched to the registrar's.",
      what:
        "**Data & Admin → Holdings Reconciliation** compares the CRM's units per folio with the registrar's and lists the differences; **Sync to CRM** fixes them. **Brokerage Reconciliation** checks, month by month, whether the AMCs paid the brokerage they owe.",
      why: [
        "Client statements and AUM are only as good as the units behind them.",
        "Unpaid brokerage is income the firm loses quietly.",
        "A monthly habit finds small problems before they become big ones.",
      ],
      example: {
        title: "A missing switch",
        body: [
          "Reconciliation shows one folio 120 units short — a switch missed in a file. Ops syncs it to the registrar's figure and notes why.",
        ],
      },
      scenarios: [
        { situation: "A difference has a known cause.", action: "Sync it to the registrar's figure." },
        { situation: "An AMC paid less brokerage.", action: "Raise it with the AMC with the month's figures." },
      ],
      steps: [
        "Open **Data & Admin → Holdings Reconciliation** and click **Run reconciliation**.",
        "Fix accepted differences with **Sync to CRM**.",
        "Open **Brokerage Reconciliation**, choose the month, click **Recompute reconciliation**.",
      ],
      tip: "Reconcile on a fixed day every month. Write down the reason for each difference, and never change data without one.",
      mistakes: [
        { mistake: "Syncing every difference without looking.", cost: "A real error in a file becomes 'truth' in the CRM." },
      ],
      openIn: { href: "/dashboard/reconciliation", label: "Open Holdings Reconciliation" },
      terms: [
        { term: "Reconciliation", meaning: "Matching two records of the same thing and explaining the differences." },
        { term: "Units", meaning: "How much of a fund the client owns." },
        { term: "Brokerage", meaning: "The commission an AMC pays the distributor." },
      ],
      quiz: [
        { q: "What does holdings reconciliation compare?", options: ["CRM units with the registrar's", "Two RMs' targets", "Leads and clients", "Birthdays"], answer: 0, why: "It matches units folio by folio." },
        { q: "What does brokerage reconciliation check?", options: ["Whether AMCs paid what they owe", "Client KYC", "Task SLAs", "Lead sources"], answer: 0, why: "It compares expected and received brokerage." },
        { q: "How often should you reconcile?", options: ["Monthly, on a fixed day", "Never", "Once a decade", "Only at audit"], answer: 0, why: "A habit catches problems early." },
      ],
    },
    {
      slug: "duplicates-merge-trash",
      title: "Duplicates, Merge Clients and Trash",
      minutes: 3,
      video: { version: 1, seconds: 57 },
      hook: "One client, one record.",
      what:
        "**Data & Admin → Find Duplicates** lists records that share a PAN, and clients that share a mobile or email. The owner or a branch head joins a true duplicate in **Merge Clients**, keeping folios and history. **Trash** keeps deleted clients for 30 days so they can be restored.",
      why: [
        "Two records split one client's AUM, SIPs and history.",
        "Merging keeps everything; deleting loses it.",
        "A client who holds money with the registrar is never put in the Trash.",
      ],
      example: {
        title: "Two Hardiks",
        body: [
          "An Excel import created 'Hardik Mehta' without a PAN; the registrar's file had him with one. Ops merges the two — one record, all folios.",
        ],
      },
      scenarios: [
        { situation: "Same PAN, two records.", action: "Tell the owner or branch head, who merges them in Merge Clients." },
        { situation: "Same mobile, different people (a family).", action: "Leave them — a shared phone is not a duplicate." },
      ],
      steps: [
        "Open **Data & Admin → Find Duplicates**; check **Duplicates** and **Shared contact details**.",
        "Report a true duplicate to the owner or branch head, who merges it in **Merge Clients**.",
        "A client deleted by mistake can be restored from **Trash** within 30 days.",
      ],
      tip: "Have duplicates merged, never deleted, so folios and history stay together. Check the PAN and date of birth first.",
      mistakes: [
        { mistake: "Merging two family members who share a phone.", cost: "Two people's money ends up on one record." },
      ],
      openIn: { href: "/dashboard/merge-clients", label: "Open Merge Clients" },
      terms: [
        { term: "Duplicate", meaning: "Two records for the same client." },
        { term: "Merge", meaning: "Joining two records into one, keeping both histories." },
        { term: "Trash", meaning: "Where deleted records wait 30 days before they are purged." },
      ],
      quiz: [
        { q: "Two records share a PAN. What do you do?", options: ["Have them merged", "Delete one", "Leave both", "Change the PAN"], answer: 0, why: "Merging keeps both records' history." },
        { q: "How long does Trash keep a deleted client?", options: ["30 days", "1 day", "Forever", "1 hour"], answer: 0, why: "After 30 days it is purged." },
        { q: "Two clients share a mobile number. Are they duplicates?", options: ["Not necessarily — check PAN and DOB", "Always", "Never check", "Delete one"], answer: 0, why: "Family members often share a phone." },
      ],
    },
    {
      slug: "fixed-deposits",
      title: "Fixed deposits and expected inflows",
      minutes: 3,
      video: { version: 1, seconds: 63 },
      hook: "Record the FD once; the maturity reminds itself.",
      what:
        "**Business → Fixed Deposits** records each FD a client places through the firm: bank, amount, rate, tenure. The CRM works out the maturity date and amount, and puts the maturity in **Expected Inflows** with a reminder task for the RM 15 days before.",
      why: [
        "Maturity money is the next investment conversation.",
        "The reminder arrives on its own — no spreadsheet of dates.",
        "Renewals keep the history: the new FD links to the old one.",
      ],
      example: {
        title: "₹5 lakh at 7.25%",
        body: [
          "Ops records Hardik's one-year HDFC Bank FD. Next December, the RM gets a task 15 days before maturity and plans where the money goes.",
        ],
      },
      scenarios: [
        { situation: "The receipt shows a maturity amount.", action: "Type it in — the receipt's figure wins over the calculation." },
        { situation: "The client renews.", action: "Use Renew on the FD, so the new one links to the old." },
      ],
      steps: [
        "Open **Business → Fixed Deposits** and click **Add FD**.",
        "Pick the client; enter the bank, amount and interest rate.",
        "Choose the tenure; check the maturity date and amount.",
        "Click **Save fixed deposit**; the maturity appears in **Expected Inflows**.",
      ],
      tip: "Enter an FD from its receipt, with the receipt number and maturity amount, and talk to the client about renewal before it matures.",
      mistakes: [
        { mistake: "Entering an FD without the receipt.", cost: "Wrong dates or amounts, and a reminder on the wrong day." },
      ],
      openIn: { href: "/dashboard/fixed-deposits", label: "Open Fixed Deposits" },
      terms: [
        { term: "FD", meaning: "Fixed deposit \u2014 money placed for a fixed term at a fixed rate." },
        { term: "Maturity", meaning: "The date the FD ends and pays out." },
        { term: "Expected inflow", meaning: "Money the firm expects a client to have available to invest." },
      ],
      quiz: [
        { q: "When does the RM get the maturity reminder?", options: ["15 days before maturity", "On the day", "A year later", "Never"], answer: 0, why: "Early enough to plan the money." },
        { q: "The receipt's maturity amount differs from the CRM's. Which wins?", options: ["The receipt's", "The CRM's", "The average", "Neither"], answer: 0, why: "The receipt is the record." },
        { q: "Where does the FD's maturity appear?", options: ["Expected Inflows", "Trash", "Leads", "Templates"], answer: 0, why: "Maturity money is an expected inflow." },
      ],
    },
    {
      slug: "transactions",
      title: "The MF transactions feed",
      minutes: 2,
      video: { version: 1, seconds: 48 },
      hook: "What the registrar actually processed.",
      what:
        "**Business → MF Transactions** lists every mutual-fund transaction the registrar reported: date, scheme, type, amount and status. Search by scheme, client or folio; registrar files can also come in through **Import**.",
      why: [
        "It is the registrar's truth — booked business is checked against it.",
        "A rejected status means the money did not go in.",
        "It answers most 'did my purchase go through?' calls in seconds.",
      ],
      example: {
        title: "Did it go through?",
        body: [
          "Hardik asks about his ₹2 lakh purchase. Ops searches his name: processed yesterday, units allotted. One call, one answer.",
        ],
      },
      scenarios: [
        { situation: "A transaction shows Rejected.", action: "Tell the RM; the client may need to pay again." },
        { situation: "The data looks wrong.", action: "Ask the registrar to correct it — don't edit it by hand." },
      ],
      steps: [
        "Open **Business → MF Transactions**.",
        "Search by scheme, client or folio.",
        "Read date, type, amount and status; use **Import** for a registrar file.",
      ],
      tip: "Never change registrar data by hand. If something is wrong, have the registrar correct it; the next file fixes the CRM.",
      mistakes: [
        { mistake: "Editing a transaction to 'fix' it.", cost: "The next file overwrites it, or two versions of the truth appear." },
      ],
      openIn: { href: "/dashboard/transactions", label: "Open MF Transactions" },
      terms: [
        { term: "Transaction", meaning: "A purchase, redemption, switch or SIP instalment processed by the registrar." },
        { term: "Folio", meaning: "The client's account number with a fund house." },
        { term: "Rejected", meaning: "Not processed by the registrar \u2014 the money did not go in." },
      ],
      quiz: [
        { q: "Where does the transactions feed come from?", options: ["The registrar's files", "RMs typing it", "Email", "Guesswork"], answer: 0, why: "It is the registrar's record." },
        { q: "The registrar's data looks wrong. What do you do?", options: ["Ask the registrar to correct it", "Edit it by hand", "Delete it", "Ignore it"], answer: 0, why: "The next file brings the correction." },
        { q: "What does Rejected status mean?", options: ["The money did not go in", "It was processed", "It is pending", "Nothing"], answer: 0, why: "A rejected transaction was not processed." },
      ],
    },
  ],
};
