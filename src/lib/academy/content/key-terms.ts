/**
 * Key terms — each lesson defines its words (AUM, SIP, RTA, mandate, EUIN …)
 * for someone new to a distribution firm, before the guide uses them.
 * Keyed by lesson key; merged into the lessons by the catalog.
 */

export type KeyTerms = { words: { term: string; meaning: string }[] };

export const KEY_TERMS: Record<string, KeyTerms> = {
  // ── Start here ───────────────────────────────────────────────────────────
  "start-here.sign-in-and-profile": {
    words: [
      { term: "CRM", meaning: "The software where the firm keeps everything about its clients and its work. Short for Customer Relationship Management." },
      { term: "Two-factor (2FA)", meaning: "Signing in with your password AND a 6-digit code from an app on your phone." },
      { term: "Audit log", meaning: "A diary the CRM writes by itself: who did what, and when." },
    ],
  },
  "start-here.finding-your-way": {
    words: [
      { term: "Sidebar", meaning: "The menu on the left side of the screen with every module, in groups." },
      { term: "Module", meaning: "One part of the CRM that does one job — Leads, Tasks, SIP Book and so on." },
      { term: "Ctrl + K", meaning: "Hold the Ctrl key and press K. A search box opens that finds any client or page." },
      { term: "Notification", meaning: "A small alert (the bell at the top) telling you something needs you." },
    ],
  },
  "start-here.your-dashboard": {
    words: [
      { term: "Dashboard", meaning: "The first screen: the most important numbers and today's to-do, on one page." },
      { term: "Balance", meaning: "How much there is right now (like money in your wallet)." },
      { term: "Period", meaning: "The stretch of time a number covers — this month, this financial year, and so on." },
      { term: "— (a dash)", meaning: "The CRM has no data for this yet. It is not the same as zero." },
    ],
  },
  "start-here.tasks": {
    words: [
      { term: "Task", meaning: "A piece of work with an owner and a due date — call a client, collect a form." },
      { term: "Due date", meaning: "The day the task should be done by." },
      { term: "Overdue", meaning: "Past its due date and still not done." },
      { term: "Escalate", meaning: "When work is late, the CRM tells the person's senior automatically." },
    ],
  },
  "start-here.where-data-comes-from": {
    words: [
      { term: "Mutual fund", meaning: "A pool of many people's money, invested together by a fund house (AMC)." },
      { term: "AMC", meaning: "Asset Management Company — the fund house, like HDFC Mutual Fund or SBI Mutual Fund." },
      { term: "Registrar (RTA)", meaning: "The record-keeper for the fund houses. In India these are CAMS and KFintech." },
      { term: "Business entry", meaning: "The firm's own note, made the same day, of the business an RM did." },
    ],
  },

  // ── Run your MFD business ────────────────────────────────────────────────
  "run-your-business.six-numbers": {
    words: [
      { term: "MFD", meaning: "Mutual Fund Distributor — a person or firm that helps people invest in mutual funds." },
      { term: "AUM", meaning: "Assets Under Management: the total value of all clients' investments made through the firm." },
      { term: "SIP", meaning: "Systematic Investment Plan: a fixed amount invested every month, automatically." },
      { term: "SIP book", meaning: "All the clients' running SIPs added up, per month." },
      { term: "Net business", meaning: "Money that came in minus money that went out, in a period." },
      { term: "Trail", meaning: "The yearly commission fund houses pay the firm, a small percentage of AUM." },
    ],
  },
  "run-your-business.aum-vs-net-business": {
    words: [
      { term: "Market", meaning: "The ups and downs of share and bond prices, which change the value of investments every day." },
      { term: "Purchase", meaning: "A client putting money into a fund." },
      { term: "Redemption", meaning: "A client taking money out of a fund." },
      { term: "RM", meaning: "Relationship Manager — the person who looks after a set of clients." },
    ],
  },
  "run-your-business.sip-book": {
    words: [
      { term: "Active SIP", meaning: "A SIP that is still running every month." },
      { term: "SIP added / stopped", meaning: "New SIPs that started, and SIPs that ended, in a period." },
      { term: "Net SIP", meaning: "SIPs added minus SIPs stopped." },
      { term: "Pause", meaning: "Stopping a SIP for a few months while keeping it alive — unlike stopping it." },
    ],
  },
  "run-your-business.sip-rejections": {
    words: [
      { term: "Rejection / bounce", meaning: "A SIP instalment the bank could not pay." },
      { term: "Mandate", meaning: "The client's permission to the bank to pay the SIP automatically every month (also called NACH / auto-debit)." },
      { term: "Insufficient balance", meaning: "Not enough money in the account on the SIP date." },
      { term: "At risk", meaning: "A SIP showing warning signs that it may stop soon." },
    ],
  },
  "run-your-business.concentration": {
    words: [
      { term: "Concentration", meaning: "How much of the firm's AUM sits with just a few clients." },
      { term: "Family / household", meaning: "Clients who belong to one family and usually decide together." },
      { term: "Top clients", meaning: "The clients with the most money invested through the firm." },
    ],
  },
  "run-your-business.retention": {
    words: [
      { term: "Retention", meaning: "Keeping the clients you already have." },
      { term: "Churn", meaning: "Clients leaving the firm." },
      { term: "Partial redemption", meaning: "Taking out some of the money, not all of it." },
      { term: "SWP", meaning: "Systematic Withdrawal Plan: taking out a fixed amount every month, instead of all at once." },
    ],
  },
  "run-your-business.lead-funnel": {
    words: [
      { term: "Lead", meaning: "A new person who might become a client." },
      { term: "Stage", meaning: "How far a lead has got: new, contacted, meeting, proposal, won or lost." },
      { term: "Conversion", meaning: "A lead becoming a client." },
      { term: "Source", meaning: "Where the lead came from — a referral, a seminar, a website form." },
      { term: "Opportunity", meaning: "An EXISTING client wanting another product — not a new lead." },
    ],
  },
  "run-your-business.team-performance": {
    words: [
      { term: "Target", meaning: "The business a person is expected to do in the year." },
      { term: "Booked business", meaning: "Business written down the day it was done (a business entry)." },
      { term: "Confirmed business", meaning: "Business the registrar has confirmed really happened." },
      { term: "Incentive", meaning: "Extra pay for business done — paid on confirmed business." },
      { term: "One-on-one", meaning: "A private monthly talk between a manager and one team member." },
    ],
  },
  "run-your-business.revenue-and-costs": {
    words: [
      { term: "Revenue", meaning: "All the money the firm earns." },
      { term: "Brokerage", meaning: "Commission the fund houses pay the firm (trail is the yearly part)." },
      { term: "Reconciliation", meaning: "Checking two lists against each other to find what is missing or wrong." },
      { term: "Cost per crore", meaning: "What the firm spends for every ₹1 crore of AUM it looks after." },
    ],
  },
  "run-your-business.compliance-health": {
    words: [
      { term: "ARN", meaning: "AMFI Registration Number — the firm's licence to distribute mutual funds." },
      { term: "EUIN", meaning: "Each employee's own code that is attached to the business they do." },
      { term: "KYC", meaning: "Know Your Client — the identity check every investor must complete." },
      { term: "Nominee", meaning: "The person who receives the investments if the investor passes away." },
      { term: "Risk profile", meaning: "A short questionnaire showing how much risk the client can take." },
      { term: "SEBI / AMFI", meaning: "SEBI is the market regulator; AMFI is the mutual fund industry body." },
    ],
  },
  "run-your-business.review-ritual": {
    words: [
      { term: "Ritual", meaning: "Something you do at the same time, the same way, every time." },
      { term: "Needs attention", meaning: "The dashboard card listing what is overdue or due today." },
      { term: "Complaint", meaning: "A client telling the firm something went wrong — it must be resolved within a set time." },
    ],
  },
};
