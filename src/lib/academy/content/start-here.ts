import type { Track } from "../types";

/** Track 0 — everyone's first 15 minutes in the CRM. */
export const START_HERE: Track = {
  key: "start-here",
  title: "Start here: AINA CRM in 15 minutes",
  audience: "Everyone",
  roles: [],
  summary: "Sign in safely, find anything in seconds, and understand the two ideas the whole CRM runs on: tasks and RTA data.",
  icon: "Compass",
  lessons: [
    {
      slug: "sign-in-and-profile",
      title: "Signing in, two-factor and your profile",
      minutes: 3,
      video: { version: 3, seconds: 89 },
      hook: "Your login opens every client's PAN, bank and holdings. Protect it.",
      what:
        "You sign in with your work email and password. Two-factor authentication (2FA) adds a six-digit code from an authenticator app on your phone. Your profile holds your photo and your signature; with the designation and phone your admin keeps on your team record, they make the sign-off clients see on emails sent in your name.",
      why: [
        "A CRM login is the key to **every client's PAN, Aadhaar, bank details and holdings**. One leaked password exposes the whole book, not just your clients.",
        "India's **DPDP Act** makes the firm answerable for how client data is protected. 2FA is the single cheapest control that stops a stolen password from being enough.",
        "Your **signature and designation** are printed at the end of every email the CRM sends to your clients. A blank profile makes those emails look unsigned and unprofessional.",
      ],
      example: {
        title: "Two RMs, one phishing email",
        body: [
          "A fake \"password expiry\" email reaches two RMs at Demo Wealth Advisors. Both type their password into the fake page.",
          "Ravi has 2FA on: the attacker has his password but not his phone, so the login fails and Ravi changes his password the same day.",
          "Meera has no 2FA: the attacker signs in and downloads her client list. The firm now has a data breach to record and report.",
        ],
      },
      scenarios: [
        { situation: "You changed your phone and the authenticator codes are gone.", action: "Ask your firm admin to reset your two-factor. Never share a code with anyone who calls asking for it — AINA and your firm will never ask." },
        { situation: "A colleague asks to use your login \"for five minutes\".", action: "Say no. Everything done under your login is recorded in the audit log as you. Ask the admin to give them the access they need." },
        { situation: "Your client says your email ended with a blank signature.", action: "Upload your signature in My profile, and ask your admin to add your designation and phone to your team record. The next email signs correctly." },
      ],
      steps: [
        "Sign in at your firm's CRM address with your work email and password.",
        "Click your avatar (top right) → **Profile**.",
        "Upload your photo and your signature (a scan on white paper works best).",
        "Check your designation and phone with your admin — they sit on your team record.",
        "In the **Two-factor authentication** box, click **Enable 2FA**, scan the QR code with Google Authenticator or Microsoft Authenticator, and type the code to confirm.",
        "From now on, keep your phone handy when you sign in.",
      ],
      mistakes: [
        { mistake: "Saving the password in a shared office browser.", cost: "Anyone who sits at that computer is you — with your whole client book." },
        { mistake: "Leaving the signature and team details blank.", cost: "Client emails go out without your signature, designation or number — they look unsigned." },
      ],
      openIn: { href: "/dashboard/settings/profile", label: "Open my profile" },
      quiz: [
        { q: "Why does the firm want 2FA on every login?", options: ["It makes the CRM faster", "A stolen password alone is then not enough to get in", "It is needed to send WhatsApp messages", "It backs up your data"], answer: 1, why: "2FA needs your phone as well as your password, so a password leaked through phishing cannot open the CRM." },
        { q: "A colleague asks to borrow your login for a few minutes. What do you do?", options: ["Share it — it is only five minutes", "Share it and change the password afterwards", "Refuse and ask the admin to give them the right access", "Write it on a sticky note for them"], answer: 2, why: "Everything done under your login is recorded as you. Access should be given properly by the admin." },
        { q: "Where does the sign-off at the bottom of client emails come from?", options: ["The client's record", "The relationship manager's own profile and team record in the CRM", "The firm's Gmail account", "It is typed in each time"], answer: 1, why: "The signature block draws the client's RM: their uploaded signature, name, designation and contact details." },
      ],
    },
    {
      slug: "finding-your-way",
      title: "Finding your way: sidebar, search and notifications",
      minutes: 3,
      video: { version: 3, seconds: 68 },
      hook: "Anything in the CRM is three keystrokes away — if you know where to press.",
      what:
        "The sidebar groups every module (Home, Work, Clients, Planning Tools, Business, Insights, Compliance, Team, Practice). **Ctrl + K** opens a search that finds any page, client, lead or family by name, PAN or mobile. The bell shows notifications: tasks given to you, approvals, client replies.",
      why: [
        "An RM who hunts through menus while a client is on the phone sounds unprepared. **Ctrl + K** finds the client in two seconds.",
        "Some pages are deliberately kept out of the menu to keep it short (audit log, campaigns, DDQ). **Ctrl + K finds them too**, behind the same permissions.",
        "Notifications are how work reaches you. A task assigned to you and never seen is a client promise silently broken.",
      ],
      example: {
        title: "The call that comes in while you are on another screen",
        body: [
          "Sunita Rao calls asking about her daughter's SIP. Her RM, Arjun, is on the Leads board.",
          "He presses **Ctrl + K**, types \"Sunita\", and her client page opens — family, SIPs and last meeting on one screen. He answers in under a minute.",
        ],
      },
      scenarios: [
        { situation: "A module your colleague mentioned is not in your sidebar.", action: "Try Ctrl + K first. If it still is not there, your role does not include it — ask your admin, do not borrow a login." },
        { situation: "The bell shows 14 unread notifications.", action: "Open each one that is a task or an approval and act or reschedule it. Mark the rest read. An unread pile hides the one that matters." },
        { situation: "You use one module many times a day.", action: "Pin it to the top of your sidebar so it is always one click away." },
      ],
      steps: [
        "Look at the sidebar groups; click a group name to fold or unfold it.",
        "Press **Ctrl + K** (Cmd + K on a Mac) and type a client's name, PAN or mobile — or a page name like \"SIP Book\".",
        "Use the arrow keys and Enter to open the result.",
        "Click the **bell** to see notifications; click one to jump to the record.",
        "Pin your most-used pages so they sit at the top of the sidebar.",
      ],
      mistakes: [
        { mistake: "Searching the Clients list page by scrolling.", cost: "Minutes per lookup, every day — and the client hears you hunting." },
        { mistake: "Ignoring the bell.", cost: "Tasks assigned to you go overdue without you ever seeing them." },
      ],
      openIn: { href: "/dashboard", label: "Open the CRM home" },
      quiz: [
        { q: "What is the fastest way to open a client's page when they call?", options: ["Scroll the Clients list", "Press Ctrl + K and type their name, PAN or mobile", "Ask a colleague", "Open Reports"], answer: 1, why: "Ctrl + K searches clients, leads, families and pages in one box." },
        { q: "A page is not in your sidebar. What should you try first?", options: ["Ask for a colleague's login", "Ctrl + K", "Log out and back in", "Nothing — it does not exist"], answer: 1, why: "Several pages are kept out of the menu on purpose; Ctrl + K finds them if your role allows." },
        { q: "Why does the bell matter?", options: ["It shows market news", "It is how tasks, approvals and replies reach you", "It shows the firm's AUM", "It plays music"], answer: 1, why: "Work assigned to you arrives as notifications; an unread one can be a client promise going overdue." },
      ],
    },
    {
      slug: "your-dashboard",
      title: "Your dashboard",
      minutes: 3,
      video: { version: 3, seconds: 71 },
      hook: "One screen that tells you what needs you today — before anything else.",
      what:
        "Every role opens on its own dashboard: the Owner, Branch Head, Relationship Manager, Operations, Insurance Team and Claims dashboards. The dropdown at the top switches between the ones you may see. Each reads top to bottom the same way: headline numbers, what needs action, the team, then analysis.",
      why: [
        "Every number on a dashboard comes from **one definition** shared by every screen. The AUM on your dashboard is the AUM in Reports — so the team argues about clients, not about whose number is right.",
        "**Action before analysis**: the top of each dashboard is what is overdue or due today. Starting your day there means nothing urgent waits behind a report.",
        "A dashboard only ever shows **what your access allows**. An RM sees their own book; a branch head their branch. Sharing a dashboard never widens what it counts.",
      ],
      example: {
        title: "Monday, 9:30 am",
        body: [
          "Priya, an RM, opens the CRM. Her Relationship Manager Dashboard shows 2 SIP rejections from Friday, 3 tasks due today and a review meeting at 4 pm.",
          "She calls the two clients whose SIPs bounced before 11 am. By the time Operations asks about the rejections, both are already handled.",
        ],
      },
      scenarios: [
        { situation: "A card shows \"—\" instead of ₹0.", action: "That means no data, not zero — for example, no business entries have been confirmed yet. Do not report it as nil business." },
        { situation: "You want to see last quarter instead of this month.", action: "Change the period in the filter bar. The cards dim while they update; wait for \"Updating…\" to finish." },
        { situation: "You always want to land on a different dashboard.", action: "Open it and choose \"Set as my default\" from its menu." },
      ],
      steps: [
        "Click **Dashboard** in the sidebar.",
        "Use the dropdown at the top to switch dashboards (you see only the ones your role allows).",
        "Read the headline row, then the attention section — act on anything red first.",
        "Change the period or RM in the filter bar; click any number to open the list behind it.",
      ],
      mistakes: [
        { mistake: "Reading a balance (AUM) as sales.", cost: "AUM rises when the market rises. Judge effort by net business and SIPs added, not by AUM growth." },
        { mistake: "Treating \"—\" as zero.", cost: "You report a month as nil when the data simply has not arrived." },
      ],
      openIn: { href: "/dashboard", label: "Open my dashboard" },
      quiz: [
        { q: "A dashboard card shows \"—\". What does that mean?", options: ["The business was zero", "There is no data for it yet", "The CRM is broken", "You are not allowed to see it"], answer: 1, why: "The CRM never prints ₹0 for an absent value. \"—\" means no data, for example no confirmed business entries yet." },
        { q: "Why is the AUM on your dashboard the same as the AUM in Reports?", options: ["Coincidence", "Every screen uses one shared definition of each number", "Reports copies the dashboard every night", "They are not the same"], answer: 1, why: "All figures come from one metrics module, so no two screens can disagree." },
        { q: "What should you look at first each morning?", options: ["The business trend chart", "The attention section — what is overdue or due today", "The AUM mix", "Top clients"], answer: 1, why: "Dashboards put action before analysis so urgent work is handled first." },
      ],
    },
    {
      slug: "tasks",
      title: "Tasks: the heartbeat of the CRM",
      minutes: 4,
      video: { version: 3, seconds: 90 },
      hook: "If it is not a task, it will be forgotten. Every follow-up in the CRM is one.",
      what:
        "A task is a piece of work with an owner and a due date: call a client, collect a form, process a redemption. Tasks are created by people, by meetings, by SIP rejections, by opportunities and by automations. The sidebar shows a red count of your overdue tasks.",
      why: [
        "**Every promise to a client becomes a task.** \"I will send the proposal tomorrow\" is a task due tomorrow. Without it, the promise lives only in someone's memory.",
        "Tasks carry **due dates and escalation**: when one runs late, the right senior person hears about it automatically — before the client complains.",
        "Opportunity follow-ups, meeting action items and claim next-actions **are** tasks. Complete the task and the follow-up clears everywhere it shows.",
      ],
      example: {
        title: "\"Please switch my fund\" on a Friday evening",
        body: [
          "Mr. Kapoor asks his RM, Arjun, on Friday evening to switch ₹2 lakh from a debt fund to a hybrid fund.",
          "Arjun creates a task for Operations due Monday with the client and the details. On Monday, Operations sees it at the top of their queue, processes it and marks it done. Arjun gets notified and calls Mr. Kapoor to confirm.",
          "Without the task, the request sits in Arjun's WhatsApp and is remembered on Wednesday — after the NAV has moved.",
        ],
      },
      scenarios: [
        { situation: "You cannot finish a task by its due date.", action: "Move the due date and add a note why, before it goes overdue. A silent overdue task escalates; an honest reschedule does not." },
        { situation: "A client asks for something that another team does.", action: "Create the task and assign it to that team member, linked to the client — do not just forward a WhatsApp." },
        { situation: "Your red overdue count keeps growing.", action: "Each morning, clear the overdue list first: complete, reschedule, or hand over. Talk to your manager if the volume is too high." },
      ],
      steps: [
        "Open **Tasks** in the sidebar (or the task box on your dashboard).",
        "Click **New task**: title, the client or lead it is about, who owns it, and the due date.",
        "When the work is done, tick it complete — add a short note of the outcome.",
        "Filter to Overdue and Due today each morning.",
      ],
      mistakes: [
        { mistake: "Doing the work but not completing the task.", cost: "It shows as overdue, escalates to your manager and drags your scorecard." },
        { mistake: "Creating a task without linking the client.", cost: "It does not appear on the client's page, so the next person who opens the client never sees it." },
      ],
      openIn: { href: "/dashboard/tasks", label: "Open Tasks" },
      quiz: [
        { q: "A client asks for a switch on Friday evening. What is the right first step?", options: ["Remember it for Monday", "Create a task for Operations, linked to the client, due Monday", "Forward the WhatsApp to the office group", "Tell the client to call back Monday"], answer: 1, why: "A linked task puts it in Operations' queue, on the client's page, with a due date and escalation." },
        { q: "You will miss a task's due date. What should you do?", options: ["Nothing — it will escalate anyway", "Delete the task", "Reschedule it with a note before it goes overdue", "Mark it complete"], answer: 2, why: "An honest reschedule keeps the record true and avoids a needless escalation." },
        { q: "How do you clear an opportunity's follow-up?", options: ["Edit the opportunity's follow-up column", "Complete its task", "Close the opportunity", "Email the client"], answer: 1, why: "Follow-ups are tasks; completing the task clears the follow-up everywhere." },
        { q: "Why must a task be linked to the client?", options: ["For billing", "So it shows on the client's page for anyone who opens it", "It is optional and does not matter", "To send it to the client"], answer: 1, why: "Linked tasks appear on the client record, so the whole team sees the open work." },
      ],
    },
    {
      slug: "where-data-comes-from",
      title: "Where client data comes from — and why it can lag",
      minutes: 3,
      video: { version: 3, seconds: 67 },
      hook: "Why yesterday's SIP is not in the CRM yet, and why that is normal.",
      what:
        "Holdings, transactions and SIPs come from the registrars — **CAMS and KFintech** — through their mailback files, which the firm imports (often automatically by email). What the firm books itself, the day an RM asks, is a **business entry**. The registrar confirms it a few days later.",
      why: [
        "The registrar is the **source of truth** for what a client actually holds. The CRM's AUM and SIP book follow the registrar, not anyone's spreadsheet.",
        "Registrar files arrive **one to four days after** a transaction. A purchase made today will not show in holdings today — that is expected, not an error.",
        "Booked business (what the team did) and registrar business (what was processed) are **linked, not added**: targets count booked entries; incentives count what the registrar processed.",
      ],
      example: {
        title: "\"My SIP started but the CRM doesn't show it\"",
        body: [
          "Neha booked a new ₹10,000 SIP for a client on the 3rd as a business entry. On the 4th, the client's holdings page still shows no SIP.",
          "On the 7th, the CAMS file arrives, the import runs, and the SIP appears — and Neha's business entry is marked \"Confirmed by RTA\".",
        ],
      },
      scenarios: [
        { situation: "A client says their redemption is not reflected.", action: "Check the date. Under four working days, explain it is in process with the registrar. Over that, raise it with Operations to check the latest import." },
        { situation: "A business entry shows \"Mismatch\" or \"Rejected\".", action: "Operations compares it with the registrar record. A rejected SIP's first debit often means a mandate or bank problem — follow up with the client." },
        { situation: "AUM looks lower than yesterday.", action: "Usually the market moved, or NAVs updated. A big drop for one client can also mean a redemption arrived in the latest file." },
      ],
      steps: [
        "Book what you did today as a business entry (Business → Business Entries).",
        "Operations imports registrar files under **RTA File Imports** (many firms receive them automatically by email).",
        "After each import, holdings, SIPs and transactions update, and business entries are matched.",
        "Check a business entry's RTA status to see whether the registrar confirmed it.",
      ],
      mistakes: [
        { mistake: "Re-entering a transaction because it \"didn't show up\".", cost: "When the registrar file arrives, the client now has a duplicate and the numbers are wrong." },
        { mistake: "Telling a client \"the system has lost it\".", cost: "It is almost always just the registrar's normal delay — and the client loses trust for nothing." },
      ],
      openIn: { href: "/dashboard/business-entries", label: "Open Business Entries" },
      quiz: [
        { q: "Where does the CRM's AUM come from?", options: ["The RM's spreadsheet", "Registrar (CAMS / KFintech) files", "The client's bank", "AMFI's website"], answer: 1, why: "Holdings come from the registrars, the source of truth for what a client holds." },
        { q: "A purchase made today is not in holdings today. Why?", options: ["The CRM lost it", "Registrar files arrive one to four days later", "The client cancelled", "It never shows"], answer: 1, why: "The registrar reports what happened a few days later; that delay is normal." },
        { q: "Targets count ___, incentives count ___.", options: ["registrar business, booked entries", "booked business entries, what the registrar processed", "AUM, SIP book", "leads, meetings"], answer: 1, why: "Targets follow booked entries (the work done that day); incentives follow business the registrar processed." },
      ],
    },
  ],
};
