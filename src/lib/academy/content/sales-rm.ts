import type { Track } from "../types";

/** Track — the Relationship Manager's day: leads to clients, meetings, reviews and business. */
export const SALES_RM: Track = {
  key: "sales-rm",
  title: "Sales / Relationship Manager",
  audience: "RMs and sales",
  roles: ["rm", "team_member", "marketing"],
  summary: "Your desk, leads, meetings, clients, families, SIPs and booking business — the RM's working day in the CRM.",
  icon: "Handshake",
  lessons: [
    {
      slug: "your-desk",
      title: "Your desk: the RM dashboard",
      minutes: 3,
      video: { version: 1, seconds: 84 },
      hook: "Where an RM starts every day.",
      what:
        "The **Relationship Manager Dashboard** opens when an RM signs in. It shows only your own clients and your own work: today's meetings, reviews, follow-ups and tasks, what is late, your targets and the next seven days.",
      why: [
        "One screen replaces a notebook, a call list and a reminder app — nothing due today can hide.",
        "**Top actions** puts the most important work first, oldest first, so the day starts with what matters.",
        "The **target tracker** shows how far you are from this month's goal while there is still time to act.",
      ],
      example: {
        title: "Monday, 9:30 am",
        body: [
          "Pooja opens her desk: 2 meetings, 3 follow-ups, 1 overdue review. Top actions lists the overdue review first.",
          "She calls that client before 10, books the review, and spends the rest of the morning on her meetings.",
        ],
      },
      scenarios: [
        { situation: "Needs my attention shows red cards.", action: "Clear the red ones first — they are genuinely late or failed work." },
        { situation: "You will not finish a task today.", action: "Give it a new date before you log off, so tomorrow's list is honest." },
      ],
      steps: [
        "Sign in — the **Relationship Manager Dashboard** opens (or pick it from the dashboard name at the top).",
        "Read **Your day** and **Top actions**.",
        "Work through **My Day**, then **Needs my attention**.",
        "Check **My target tracker** and **Upcoming 7 days**.",
      ],
      tip: "Start the day from Top actions; before you log off, close or re-date every line in My Day.",
      mistakes: [
        { mistake: "Working from memory or WhatsApp instead of the desk.", cost: "Follow-ups slip and nobody can see what you promised." },
        { mistake: "Leaving overdue items without a new date.", cost: "The list fills with noise and real priorities hide." },
      ],
      openIn: { href: "/dashboard", label: "Open my dashboard" },
      terms: [
        { term: "RM", meaning: "Relationship Manager — the person who looks after a set of clients." },
        { term: "Follow-up", meaning: "The next promised contact with a lead or client, with a date." },
        { term: "Target", meaning: "The business the firm expects from you in a month or year." },
      ],
      quiz: [
        { q: "Where should an RM start the day?", options: ["Reports", "Top actions on the RM dashboard", "Settings", "The calendar app on the phone"], answer: 1, why: "Top actions lists the most important work first, oldest first." },
        { q: "What does red mean on the desk?", options: ["Good performance", "Genuinely late or failed work", "A new client", "Nothing in particular"], answer: 1, why: "Red is reserved for work that is really overdue or failed." },
        { q: "A task can't be done today. What should you do?", options: ["Leave it", "Delete it", "Give it a new date", "Mark it complete"], answer: 2, why: "A new date keeps tomorrow's list honest and the promise visible." },
      ],
    },
    {
      slug: "leads",
      title: "Leads: capture, journey, follow-up",
      minutes: 4,
      video: { version: 1, seconds: 87 },
      hook: "Every enquiry in, every lead moving, none forgotten.",
      what:
        "A **lead** is a person who may become a client. Each lead moves on a board through stages — **New → Contacted → Meeting Scheduled → Meeting Done → Proposal Sent → Won** (or Lost). An existing client who wants another product is an **opportunity**, not a lead.",
      why: [
        "Most leads are lost to **silence**, not to competitors — the board shows who has had no contact.",
        "Every call logged builds a history, so anyone can pick the lead up if you are away.",
        "Converting a won lead turns it into a client record without retyping anything.",
      ],
      example: {
        title: "A referral at 6 pm",
        body: [
          "A client refers his colleague Amit. The RM adds him that evening with name, phone and email, and calls the next morning.",
          "The call is logged, a meeting is scheduled from the lead page, and the lead moves to Meeting Scheduled by itself.",
        ],
      },
      scenarios: [
        { situation: "The person is already a client and wants insurance.", action: "Start an opportunity on the client page — a new lead would duplicate them." },
        { situation: "A lead stops answering.", action: "Log each attempt, set the next date; after the firm's limit, mark Lost with a reason." },
      ],
      steps: [
        "Open **Clients → Leads**.",
        "Click **New lead**, fill **Name**, **Phone** and **Email**, then **Create lead**. The lead appears on the board under **New** — click it to open its page.",
        "On the lead page use **Log activity** after every call and **Schedule meeting** when one is agreed.",
        "When the client says yes, click **Convert to client**.",
      ],
      tip: "Call every new lead within 24 hours, and set the next follow-up date after every conversation.",
      mistakes: [
        { mistake: "Adding an existing client as a lead.", cost: "A duplicate person, and conversion fails on the PAN." },
        { mistake: "Calls not logged.", cost: "No history; the next person repeats the same questions." },
      ],
      openIn: { href: "/dashboard/leads", label: "Open Leads" },
      terms: [
        { term: "Lead", meaning: "Someone who may become a client but has not invested through the firm yet." },
        { term: "Stage", meaning: "Where the lead is in the journey — New, Contacted, Meeting, Proposal, Won or Lost." },
        { term: "Convert", meaning: "Turn a won lead into a client record." },
      ],
      quiz: [
        { q: "An existing client wants a new SIP. What do you create?", options: ["A new lead", "An opportunity on the client page", "A complaint", "Nothing"], answer: 1, why: "A lead is a new person; an existing client gets an opportunity." },
        { q: "How soon should a new lead get the first call?", options: ["Within 24 hours", "Within a month", "When they call back", "After the proposal"], answer: 0, why: "Interest cools fast; the first day matters most." },
        { q: "What should follow every conversation with a lead?", options: ["Nothing", "A logged activity and the next follow-up date", "A proposal", "Converting the lead"], answer: 1, why: "History plus a next date keeps the lead moving." },
      ],
    },
    {
      slug: "meetings",
      title: "Meetings: attendees and action items",
      minutes: 4,
      video: { version: 1, seconds: 80 },
      hook: "Schedule it properly, and every promise made in it becomes a task.",
      what:
        "A **meeting** is with a client, a lead or someone else whose name you type. Attendees are looked up — team members, clients, leads, or a guest. Each **action item** has an owner and a due date, and the CRM creates its **task** the moment you save.",
      why: [
        "An agenda sent in advance makes meetings shorter and decisions faster.",
        "Action items as tasks mean promises are tracked, not remembered.",
        "The meeting shows on the client's record, your calendar and the desk of every team member attending.",
      ],
      example: {
        title: "A half-yearly review",
        body: [
          "The RM schedules a review with Hardik Mehta, agenda: performance, SIP step-up, nominee update.",
          "In the meeting Hardik agrees to raise his SIP. The RM adds an action item for Operations with a due date; the task appears on their list at once.",
        ],
      },
      scenarios: [
        { situation: "A colleague joins the meeting.", action: "Add them as an attendee — they see it in their meetings and calendar." },
        { situation: "The client asks for something during the meeting.", action: "Add an action item with an owner and date before you leave the page." },
      ],
      steps: [
        "Open **Work → Meetings**, click **Add Meeting**.",
        "Choose Client, Lead or Family and pick the person.",
        "Fill **Subject**, **Discussion points**, date, time and mode; add colleagues attending.",
        "Click **Schedule meeting**. After the meeting, add the **action items**.",
      ],
      tip: "Add action items the same day, each with an owner and a due date.",
      mistakes: [
        { mistake: "No agenda.", cost: "The meeting drifts and the client is unprepared." },
        { mistake: "Promises kept in your head.", cost: "They are forgotten and trust drops." },
      ],
      openIn: { href: "/dashboard/review-meetings", label: "Open Meetings" },
      terms: [
        { term: "Agenda", meaning: "The points to discuss, shared before the meeting." },
        { term: "Action item", meaning: "Something promised in the meeting, with an owner and a due date — saved as a task." },
        { term: "Attendee", meaning: "A person in the meeting: a team member, client, lead or guest." },
      ],
      quiz: [
        { q: "What happens when you save an action item?", options: ["Nothing until the meeting is complete", "Its task is created at once", "An email goes to the client", "It is deleted"], answer: 1, why: "Each action item creates its task on the first save." },
        { q: "Why add a colleague as an attendee?", options: ["It is required", "They see the meeting in their list and calendar", "It changes the client's RM", "No reason"], answer: 1, why: "Looked-up attendees get the meeting on their own desk." },
        { q: "When should action items be added?", options: ["Next month", "The same day", "Only for big clients", "Never"], answer: 1, why: "Same-day entry is when details are still fresh." },
      ],
    },
    {
      slug: "client-360",
      title: "Client 360 and reviews",
      minutes: 3,
      video: { version: 1, seconds: 72 },
      hook: "Everything about a client on one page.",
      what:
        "The **client page** puts the whole relationship in one place: the **Relationship summary** (family, RM, AUM, SIP, last meeting, next review, risk profile), and tabs for **Portfolio**, **KYC & Profile** and **Engagement**.",
      why: [
        "Two minutes here before a call means the client never has to repeat themselves.",
        "Gaps — missing nominee, expired risk profile, no recent meeting — are visible before they become problems.",
        "Reviews on time keep clients invested through bad markets.",
      ],
      example: {
        title: "Before the call",
        body: [
          "Before calling Hardik, the RM sees his last meeting was eight months ago and his risk profile is due. The call becomes a review booking, not a sales pitch.",
        ],
      },
      scenarios: [
        { situation: "Next review date has passed.", action: "Book the review now and record it as a meeting." },
        { situation: "A detail is missing (nominee, email).", action: "Fill it in from KYC & Profile, or ask the client on the next call." },
      ],
      steps: [
        "Open **Clients → Clients**, search the name and open the client.",
        "Read the **Relationship summary** at the top.",
        "Check **Portfolio**, **KYC & Profile** and **Engagement**.",
      ],
      tip: "Spend two minutes on the client page before every call or meeting.",
      mistakes: [
        { mistake: "Calling without looking at the record.", cost: "You ask what the firm already knows." },
        { mistake: "Ignoring gaps on the page.", cost: "A missing nominee or KYC turns into a problem at the worst moment." },
      ],
      openIn: { href: "/dashboard/investors", label: "Open Clients" },
      terms: [
        { term: "Client 360", meaning: "The full picture of one client on one page." },
        { term: "Review", meaning: "A regular meeting to check the client's portfolio against their goals." },
        { term: "Risk profile", meaning: "How much risk the client can and wants to take; needed before advice." },
      ],
      quiz: [
        { q: "Where do you see last meeting and next review at a glance?", options: ["Reports", "Relationship summary on the client page", "Settings", "Leads"], answer: 1, why: "The summary at the top shows them." },
        { q: "Which tab shows nominee and bank details?", options: ["Portfolio", "KYC & Profile", "Engagement", "Overview"], answer: 1, why: "KYC & Profile holds identity, nominee and bank details." },
        { q: "Why look at the client page before a call?", options: ["It is required by law", "So the client does not repeat themselves", "To change the RM", "No reason"], answer: 1, why: "Knowing the history is what good service feels like." },
      ],
    },
    {
      slug: "families",
      title: "Families: the household view",
      minutes: 3,
      video: { version: 1, seconds: 64 },
      hook: "Money decisions are made by households — see them together.",
      what:
        "A **family** groups clients of one household under a **head**. The family page shows every member, the combined AUM and SIP, and the family's health. The family's RM is the head's RM, and members follow it by default.",
      why: [
        "Five PANs of one household can be your largest relationship — you only see it as a family.",
        "Reviews with the head cover everyone's goals at once.",
        "Address and review frequency come from the family, so they are entered once.",
      ],
      example: {
        title: "The Mehta family",
        body: [
          "Hardik, his wife and two children are four clients. As a family they are the firm's second-largest relationship, so they get a senior RM and a yearly family review.",
        ],
      },
      scenarios: [
        { situation: "A new client is the spouse of an existing client.", action: "Map them into the family — they take the head's RM and address by default." },
        { situation: "The head changes.", action: "Make the new head on the family page; members follow the new head's RM." },
      ],
      steps: [
        "Open **Clients → Families**.",
        "Use the category chips to see HNI families first.",
        "Open a family: head, members, combined AUM and SIP.",
      ],
      tip: "Review each family as one unit, with at least one family meeting a year with the head.",
      mistakes: [
        { mistake: "Treating family members as separate clients.", cost: "You miss the household's real size and its shared goals." },
      ],
      openIn: { href: "/dashboard/families", label: "Open Families" },
      terms: [
        { term: "Family head", meaning: "The main person of the household; the family's RM is the head's RM." },
        { term: "Combined AUM", meaning: "The investments of all family members added together." },
      ],
      quiz: [
        { q: "Whose RM does a family follow?", options: ["The youngest member's", "The head's", "Whoever added it", "The branch head's"], answer: 1, why: "The family's RM is the head's RM; members follow it by default." },
        { q: "Why look at clients as families?", options: ["It looks nicer", "The household is the real relationship and decision-maker", "It is faster to type", "No reason"], answer: 1, why: "Money decisions are made together; risk and opportunity sit at family level." },
        { q: "How often should a family be reviewed together, at least?", options: ["Never", "Once a year", "Every ten years", "Only when they complain"], answer: 1, why: "A yearly family review keeps everyone's goals aligned." },
      ],
    },
    {
      slug: "sip-followup",
      title: "SIP follow-up: rejections and at-risk",
      minutes: 3,
      video: { version: 1, seconds: 64 },
      hook: "A bounced SIP is a phone call, not a statistic.",
      what:
        "Your desk shows your clients' **SIP rejections** — debits that failed. **SIP Book → Rejections** gives the reason for each; **At-risk** lists SIPs close to stopping.",
      why: [
        "Most rejections are fixed in one call: low balance, a mandate limit, a changed bank.",
        "A SIP that stops is lost AUM growth for years, not one month.",
        "Rejections often signal a change in the client's life worth knowing about.",
      ],
      example: {
        title: "Aarav's SIP",
        body: [
          "Aarav's SIP bounced twice for insufficient balance — salary arrives on the 7th, the SIP date is the 5th. The RM moves the date and notes it on the task.",
        ],
      },
      scenarios: [
        { situation: "First bounce, low balance.", action: "Call within 48 hours; move the date after salary credit if needed." },
        { situation: "Mandate problem.", action: "Ask Operations for a new mandate and tell the client to expect the bank's request." },
      ],
      steps: [
        "On your desk, open the **SIP** section.",
        "Open **Business → SIP Book → At-risk** and call those clients first.",
        "Open **Rejections** for the reason behind each bounce.",
        "Record the outcome on the task and complete it.",
      ],
      tip: "Talk to the client within 48 hours, and write the cause and outcome on the task before closing it.",
      mistakes: [
        { mistake: "Only sending an automated message.", cost: "The next debit fails too." },
      ],
      openIn: { href: "/dashboard/sip-rejections", label: "Open SIP Rejections" },
      terms: [
        { term: "SIP rejection", meaning: "A monthly SIP debit that the bank did not pay." },
        { term: "Mandate", meaning: "The client's permission to the bank to pay the SIP every month." },
        { term: "At-risk SIP", meaning: "A SIP showing signs it may stop soon." },
      ],
      quiz: [
        { q: "How soon should you act on a rejection?", options: ["48 hours", "Next quarter", "After 3 bounces", "Never"], answer: 0, why: "Speed saves the next debit." },
        { q: "Where do you see the reason for each bounce?", options: ["SIP Book → Rejections", "Settings", "Families", "Reports only"], answer: 0, why: "The Rejections tab shows each reason." },
        { q: "What goes on the task before closing it?", options: ["Nothing", "The cause and outcome", "A new lead", "The client's password"], answer: 1, why: "History prevents the same problem next month." },
      ],
    },
    {
      slug: "booking-business",
      title: "Booking business and your targets",
      minutes: 3,
      video: { version: 1, seconds: 71 },
      hook: "Book it the day the client says yes.",
      what:
        "A **business entry** records what a client asked for: client, product, schemes, amount, lumpsum or SIP. Operations processes it, and the registrar's file confirms it 3–4 days later. **Targets count booked business**.",
      why: [
        "Booking the same day means Operations can act at once and nothing is forgotten.",
        "Your target tracker moves with every entry, so you see your month in real time.",
        "Each entry is later matched to the registrar's record — a rejection shows up on it.",
      ],
      example: {
        title: "A Friday lumpsum",
        body: [
          "Hardik agrees to invest ₹5 lakh on Friday evening. The RM books it right away; Operations processes it Monday morning, and the RTA confirms it on Thursday.",
        ],
      },
      scenarios: [
        { situation: "The client changes the amount after booking.", action: "Edit the entry before Operations processes it, or tell Operations." },
        { situation: "The entry shows Rejected by RTA.", action: "Call the client the same day and fix the cause." },
      ],
      steps: [
        "Open **Business → Business Entries**, click **New entry**.",
        "Pick the client and the product.",
        "Add schemes from the Scheme Master with amount and type.",
        "Click **Save entry**; follow it on your **target tracker**.",
      ],
      tip: "Book business the day the client agrees — targets count booked business.",
      mistakes: [
        { mistake: "Waiting for the RTA before booking.", cost: "Operations starts late and your tracker is days behind." },
      ],
      openIn: { href: "/dashboard/business-entries", label: "Open Business Entries" },
      terms: [
        { term: "Business entry", meaning: "Your record of what a client asked to invest or redeem." },
        { term: "RTA", meaning: "The registrar (CAMS, KFintech) that confirms transactions for the fund houses." },
        { term: "Booked business", meaning: "Business recorded as entries — what your targets count." },
      ],
      quiz: [
        { q: "When should business be booked?", options: ["The day the client agrees", "After the RTA confirms", "At month end", "Never"], answer: 0, why: "Same-day booking lets Operations act and keeps targets live." },
        { q: "What do targets count?", options: ["Booked business", "Only AUM", "Calls made", "Leads added"], answer: 0, why: "The firm's rule: targets count booked business." },
        { q: "How does the RTA's result reach the entry?", options: ["It doesn't", "The entry is matched to the registrar's record automatically", "You type it", "By email only"], answer: 1, why: "Entries are matched after every RTA import." },
      ],
    },
    {
      slug: "discovery-risk",
      title: "Discovery and risk profile",
      minutes: 4,
      video: { version: 1, seconds: 82 },
      hook: "Know the client before you recommend anything.",
      what:
        "A **discovery** (fact-find) records the client's income, expenses, assets, loans, insurance, goals and risk profile in ten sections. The **risk profile** — the client's confirmed category — decides what may be recommended.",
      why: [
        "Suitability starts with facts: a recommendation without them cannot be defended.",
        "Whatever the CRM already holds fills in by itself, so the meeting goes on the gaps.",
        "An MF proposal needs a client-confirmed risk profile signed in the last 12 months.",
      ],
      example: {
        title: "Hardik's first review",
        body: [
          "Before Hardik's review the RM starts a discovery; his family, holdings and SIPs are already filled. In the meeting they complete income, loans and goals, and Hardik confirms his risk profile from the link.",
        ],
      },
      scenarios: [
        { situation: "The client is short of time in the meeting.", action: "Use Share client link so they finish the form at home." },
        { situation: "A profile shows Expired.", action: "Send the questionnaire link before any new recommendation." },
      ],
      steps: [
        "Open **Clients → Discovery (Fact-find)** and click **New discovery**; pick the client.",
        "Fill the ten sections; use **Share client link** to let the client complete it.",
        "Open **Clients → Risk Profiles** for anyone **Due for review** or **Expired**.",
        "Use **New Risk Profile**, or send the link so the client fills and confirms it.",
      ],
      tip: "No MF proposal without a confirmed risk profile; review it every year and get any age-suggested (provisional) profile confirmed by the client.",
      mistakes: [
        { mistake: "Guessing the risk category from age.", cost: "A provisional profile is not consent — the proposal is blocked and the advice indefensible." },
      ],
      openIn: { href: "/dashboard/discovery", label: "Open Discovery" },
      terms: [
        { term: "Fact-find", meaning: "A structured record of the client's money life: income, assets, loans, goals." },
        { term: "Risk profile", meaning: "The client's confirmed appetite for risk, from a questionnaire." },
        { term: "Provisional profile", meaning: "An age-suggested category the client has not yet confirmed." },
      ],
      quiz: [
        { q: "What does an MF proposal need?", options: ["A confirmed risk profile from the last 12 months", "Only a PAN", "A family", "Nothing"], answer: 0, why: "The proposal gate requires a client-confirmed profile signed in the last 12 months." },
        { q: "Is an age-suggested profile enough?", options: ["Yes", "No — the client must confirm it", "Only for HNIs", "Only in March"], answer: 1, why: "Provisional profiles must be confirmed by the client." },
        { q: "How can the client fill the fact-find at home?", options: ["Share client link", "Print and post", "They can't", "Email a spreadsheet"], answer: 0, why: "Share client link sends a secure form." },
      ],
    },
    {
      slug: "proposals",
      title: "Proposals: prepare, send, get approval",
      minutes: 4,
      video: { version: 1, seconds: 64 },
      hook: "A proposal is advice the client can read, keep and approve.",
      what:
        "A **proposal** is built in four steps — **Client**, **Recommend**, **Review as client**, **Send**. The client approves it from a secure link; its status moves Draft → Sent → Accepted or Rejected.",
      why: [
        "It records exactly what was recommended and why — your protection in any dispute.",
        "The client's approval is captured, not assumed.",
        "Disclosures are added automatically, so every proposal is compliant.",
      ],
      example: {
        title: "Hardik's portfolio plan",
        body: [
          "The RM builds a plan with two schemes and a monthly SIP, reads it once in Review as client, and sends it. Hardik approves it that evening; the RM books the business next morning.",
        ],
      },
      scenarios: [
        { situation: "The proposal is blocked for an MF scheme.", action: "Get the client's risk profile confirmed first." },
        { situation: "The client wants changes.", action: "Edit the draft and send the new version." },
      ],
      steps: [
        "Open **Planning Tools → Proposals** and click **New proposal**.",
        "Choose **Existing client** and pick the client.",
        "Add a title and cover letter, then **Recommend** schemes and amounts.",
        "Read it in **Review as client**, then **Send**.",
      ],
      tip: "Read every proposal once in Review as client before you send it.",
      mistakes: [
        { mistake: "Recommending on WhatsApp instead of a proposal.", cost: "No record of the advice and no client approval." },
      ],
      openIn: { href: "/dashboard/proposals", label: "Open Proposals" },
      terms: [
        { term: "Proposal", meaning: "A written recommendation the client approves from a link." },
        { term: "Review as client", meaning: "A preview showing exactly what the client will see." },
      ],
      quiz: [
        { q: "What are the four steps?", options: ["Client, Recommend, Review as client, Send", "Call, Email, Visit, Close", "Draft, Print, Sign, File", "None"], answer: 0, why: "Those are the proposal builder's four steps." },
        { q: "How does the client approve?", options: ["From a secure link", "By phone only", "They don't", "By visiting the office"], answer: 0, why: "The client approves from the proposal link." },
        { q: "What must you do before sending?", options: ["Review as client", "Nothing", "Delete the draft", "Call the AMC"], answer: 0, why: "Reading it as the client catches mistakes." },
      ],
    },
    {
      slug: "onboarding-link",
      title: "Client onboarding link",
      minutes: 3,
      video: { version: 1, seconds: 63 },
      hook: "Documents by secure link, never by WhatsApp chat.",
      what:
        "From the client page, **Engagement → Documents → Request from client** creates a secure link. The client uploads PAN, Aadhaar, bank proof and photo from their phone, and the files land on the client record by themselves. **Client setup** shows what is still missing.",
      why: [
        "Documents in personal chats are a data-protection risk and get lost.",
        "Uploads arrive straight on the record — nobody re-files anything.",
        "The client finishes at their own pace, and Client setup shows what is left.",
      ],
      example: {
        title: "Same-day link",
        body: [
          "Hardik says yes at 4 pm; the RM sends the link by 4:15. Two documents arrive that evening; the RM calls two days later about the cancelled cheque.",
        ],
      },
      scenarios: [
        { situation: "The client sends documents on WhatsApp anyway.", action: "Thank them, send the link and ask them to upload there; delete the chat copies." },
        { situation: "Nothing arrives in two days.", action: "Make a reminder call; resend the link if it expired." },
      ],
      steps: [
        "Open the client page; check **Client setup** for what is missing.",
        "Open the **Engagement** tab; in **Documents**, click **Request from client**.",
        "Choose the documents and click **Generate link**.",
        "Send it with **Send via WhatsApp** or **Send via Email**.",
      ],
      tip: "Send the link the day the client says yes, and call if nothing arrives in two days.",
      mistakes: [
        { mistake: "Collecting KYC documents in WhatsApp chats.", cost: "Client data sits on personal phones — a compliance risk." },
      ],
      openIn: { href: "/dashboard/investors", label: "Open Clients" },
      terms: [
        { term: "Document-collection link", meaning: "A secure, expiring link where the client uploads documents." },
        { term: "Client setup", meaning: "The checklist of what the client record still needs." },
      ],
      quiz: [
        { q: "How should KYC documents be collected?", options: ["Secure link", "WhatsApp chat", "Personal email", "Photos on your phone"], answer: 0, why: "The link keeps documents secure and files them on the record." },
        { q: "Where do uploaded files appear?", options: ["On the client record automatically", "In your downloads", "Nowhere", "In a shared drive"], answer: 0, why: "Uploads land on the client's Documents section." },
        { q: "Nothing uploaded after two days — what next?", options: ["A reminder call", "Close the client", "Wait a month", "Nothing"], answer: 0, why: "A short call usually gets it done." },
      ],
    },
    {
      slug: "opportunities",
      title: "Opportunities: existing clients, new products",
      minutes: 3,
      video: { version: 1, seconds: 74 },
      hook: "An existing client asking for more is an opportunity, not a lead.",
      what:
        "When a client wants another product — health or term insurance, a new SIP, an FD — start an **opportunity** on their client page. It walks through discussion, suitability, proposal and processing, skipping steps already done, and puts each follow-up on your task list.",
      why: [
        "A new lead would duplicate the person and fail at conversion on the PAN.",
        "Everything about the client stays in one place.",
        "Follow-ups are tasks, so nothing goes cold.",
      ],
      example: {
        title: "Health cover for the Mehtas",
        body: [
          "Hardik asks about a family floater. The RM starts a Health / Mediclaim opportunity with a follow-up in two days; the Cross-sell card now shows Health as Interested.",
        ],
      },
      scenarios: [
        { situation: "The client wants it after Diwali.", action: "Choose Later and pick the revisit date — the CRM reminds you before it." },
        { situation: "The client says no.", action: "Close it as lost with the reason." },
      ],
      steps: [
        "On the client page, in **Opportunities**, click **New opportunity**.",
        "Choose the **Product** and a follow-up date.",
        "Choose **Now** or **Later**, then **Start opportunity**.",
        "Track all of them at **Clients → Opportunities**.",
      ],
      tip: "When an existing client asks for a new product, start an opportunity — never a new lead.",
      mistakes: [
        { mistake: "Creating a lead for an existing client.", cost: "A duplicate person and a broken history." },
      ],
      openIn: { href: "/dashboard/opportunities", label: "Open Opportunities" },
      terms: [
        { term: "Opportunity", meaning: "An existing client's interest in another product, tracked step by step." },
        { term: "Later", meaning: "Parked until a date; the CRM reminds you before it." },
      ],
      quiz: [
        { q: "An existing client wants health insurance. What do you create?", options: ["An opportunity", "A new lead", "A new family", "Nothing"], answer: 0, why: "Existing clients get opportunities, not leads." },
        { q: "The client wants it in three months?", options: ["Choose Later with a date", "Delete it", "Create a lead", "Ignore it"], answer: 0, why: "Later parks it and sets a reminder." },
        { q: "Where is an opportunity's next follow-up?", options: ["It is a task on your list", "On paper", "In Settings", "Nowhere"], answer: 0, why: "Follow-ups are tasks." },
      ],
    },
    {
      slug: "calculators-fhc",
      title: "Calculators and the Financial Health Check",
      minutes: 3,
      video: { version: 1, seconds: 64 },
      hook: "Show the client their own numbers.",
      what:
        "**Planning Tools → Calculators** holds ready **Meeting packs** (first discovery, win the SIP, portfolio review, retirement, family protection) and 100+ calculators. The **Financial Health Check** builds a five-step report — profiling, cash and assets, protection, goals, roadmap — to print and share.",
      why: [
        "A client trusts numbers worked out with them, in the meeting.",
        "Meeting packs give you the right three or four tools for each conversation.",
        "The Health Check turns a meeting into a document the client keeps.",
      ],
      example: {
        title: "The SIP conversation",
        body: [
          "Riya hesitates at ₹10,000 a month. The RM opens the Win the SIP pack and shows the cost of a five-year delay in her own numbers.",
        ],
      },
      scenarios: [
        { situation: "The client asks what return to expect.", action: "Show a range with the assumptions stated — never a promise." },
        { situation: "A first meeting with a new family.", action: "Use the First discovery pack, then a Health Check." },
      ],
      steps: [
        "Open **Planning Tools → Calculators**; start from a **Meeting pack**.",
        "Open a calculator and enter the client's own numbers.",
        "For the full picture, open **Financial Health Check → New Health Check**.",
        "Work through the five steps and share the report.",
      ],
      tip: "Run calculators with the client's own numbers, state the assumptions, and never guarantee returns.",
      mistakes: [
        { mistake: "Promising the calculator's return.", cost: "Mis-selling — returns are illustrations, not guarantees." },
      ],
      openIn: { href: "/dashboard/calculators", label: "Open Calculators" },
      terms: [
        { term: "Meeting pack", meaning: "A ready set of calculators for one kind of client conversation." },
        { term: "Financial Health Check", meaning: "A five-step report of the client's finances to print and share." },
      ],
      quiz: [
        { q: "Can you promise the return a calculator shows?", options: ["No — it is an illustration with assumptions", "Yes", "Only for SIPs", "Only for debt funds"], answer: 0, why: "Calculators illustrate; they never guarantee." },
        { q: "Where do you start for a first meeting?", options: ["The First discovery meeting pack", "Settings", "Reports", "Templates"], answer: 0, why: "Meeting packs group the right tools for each conversation." },
        { q: "How many steps does the Health Check have?", options: ["Five", "Two", "Ten", "One"], answer: 0, why: "Profiling, cash & assets, protection, goals, roadmap." },
      ],
    },
    {
      slug: "messages",
      title: "WhatsApp and email from the CRM",
      minutes: 3,
      video: { version: 1, seconds: 63 },
      hook: "Every client message from the CRM, never from a personal phone.",
      what:
        "On a client page, **Send mail** and **Send WhatsApp** open a template; the CRM fills the client's name, RM and details. Every send passes the consent and compliance check, and lands in the client's **Engagement** history.",
      why: [
        "Consent and compliance are checked on every message automatically.",
        "The firm keeps the record, not your phone.",
        "Templates keep the firm's voice consistent and approved.",
      ],
      example: {
        title: "A review reminder",
        body: [
          "The RM sends Hardik the suitability review email from the client page. It shows in Engagement with its delivery status.",
        ],
      },
      scenarios: [
        { situation: "The client opted out of marketing.", action: "Marketing is blocked; service messages still go." },
        { situation: "A WhatsApp template is not yet approved by Meta.", action: "It delivers only inside the 24-hour window the client opened." },
      ],
      steps: [
        "Open the client page and click **Send mail**.",
        "Pick a **Template**; fill only the fields the CRM asks for, and send.",
        "For WhatsApp, use **Send WhatsApp**.",
        "See every message in the **Engagement** tab.",
      ],
      tip: "Send client messages from the CRM, not personal WhatsApp — consent, compliance and the record come with it.",
      mistakes: [
        { mistake: "Messaging clients from a personal number.", cost: "No consent check, no record, and the relationship leaves with the phone." },
      ],
      openIn: { href: "/dashboard/investors", label: "Open Clients" },
      terms: [
        { term: "Template", meaning: "An approved message with blanks the CRM fills for each client." },
        { term: "Consent", meaning: "The client's permission; an opt-out always blocks." },
      ],
      quiz: [
        { q: "Where should client messages be sent from?", options: ["The CRM", "Your personal WhatsApp", "Any email", "SMS from your phone"], answer: 0, why: "The CRM checks consent and keeps the record." },
        { q: "Where do sent messages appear?", options: ["The client's Engagement tab", "Nowhere", "Only in your phone", "Settings"], answer: 0, why: "Every send is logged on the client." },
        { q: "The client opted out of marketing. Can a service message go?", options: ["Yes", "No", "Only on Sundays", "Only by SMS"], answer: 0, why: "Opt-out blocks marketing; service messages still go." },
      ],
    },
    {
      slug: "insurance-basics",
      title: "Insurance basics for RMs",
      minutes: 3,
      video: { version: 1, seconds: 62 },
      hook: "Protection first, then wealth.",
      what:
        "**Planning Tools → Life Insurance** lists your clients' policies with insurer, plan, cover, premium and next due date. **Renewals** shows premiums falling due; **Protection gap** shows clients with too little cover — or no record of cover.",
      why: [
        "A lapsed policy can leave a family unprotected at the worst time.",
        "Renewal reminders keep the client's cover and your relationship alive.",
        "The gap view is the most useful insurance conversation you can have.",
      ],
      example: {
        title: "A renewal saved",
        body: [
          "Naina's health policy is due in ten days. The RM calls her today; she pays on time and the cover continues.",
        ],
      },
      scenarios: [
        { situation: "Protection gap shows no record of cover.", action: "Ask the client — a blank is a record gap, not a sales prompt." },
        { situation: "A premium is past due.", action: "Call the same day; the grace period is short." },
      ],
      steps: [
        "Open **Planning Tools → Life Insurance**.",
        "Check **Policies** for cover, premium and due dates; add a new one with **New life policy**.",
        "Open **Renewals** and **Protection gap** for who needs a call.",
      ],
      tip: "Set cover from the client's need — income, loans and dependants — and talk about renewal 15 days before the due date.",
      mistakes: [
        { mistake: "Treating a blank field as 'needs cover'.", cost: "It may be a missing record; selling on it is mis-selling." },
      ],
      openIn: { href: "/dashboard/insurance", label: "Open Insurance" },
      terms: [
        { term: "Sum assured", meaning: "The amount the policy pays out." },
        { term: "Protection gap", meaning: "The difference between the cover a client needs and what they hold." },
        { term: "Lapse", meaning: "A policy that stopped because the premium was not paid." },
      ],
      quiz: [
        { q: "How early should you talk about a renewal?", options: ["About 15 days before the due date", "After it lapses", "Never", "A year later"], answer: 0, why: "Early calls keep the cover in force." },
        { q: "Protection gap shows 'no record'. What does it mean?", options: ["A record gap — ask the client", "They definitely need cover", "Ignore it", "Sell term insurance at once"], answer: 0, why: "A blank is a missing record, not a fact about the client." },
        { q: "What decides the right cover?", options: ["Income, loans and dependants", "The highest premium", "The insurer's target", "Guesswork"], answer: 0, why: "Cover follows the client's need." },
      ],
    },
  ],
};
