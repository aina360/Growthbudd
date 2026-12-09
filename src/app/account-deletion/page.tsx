import type { Metadata } from "next";
import { LegalShell, H2, P, UL } from "@/components/legal/LegalShell";
import { LEGAL } from "@/lib/legal/company";

/**
 * Public page Google Play requires for an app with sign-in: how a person asks
 * for their account (and its data) to be deleted. Same terms as /privacy
 * (sections 7 Retention, 8 Your rights, 10 Grievance Officer) — keep them in step.
 */
export const metadata: Metadata = {
  title: `Delete your account · ${LEGAL.brand}`,
  description: `How to delete an ${LEGAL.brand} CRM account, and what happens to its data.`,
};

export default function AccountDeletionPage() {
  return (
    <LegalShell
      title="Delete your account"
      intro={`How to ask ${LEGAL.legalEntity} ("${LEGAL.brand}") to delete a sign-in to the ${LEGAL.brand} CRM — on the web and in the ${LEGAL.brand} CRM Android app — and what happens to its data.`}
    >
      <H2>1. Who this is for</H2>
      <P>
        {LEGAL.brand} CRM accounts belong to the staff of the financial-services firms that use it. If you are a
        client of one of those firms, you do not have an {LEGAL.brand} account: please ask that firm about your
        data (it is the data fiduciary for it, see our Privacy Policy).
      </P>

      <H2>2. How to ask</H2>
      <UL
        items={[
          <>The quickest way: ask your firm&apos;s owner or administrator to remove you from the team. They can do it in the CRM, and your sign-in stops working at once.</>,
          <>
            Or email our Grievance Officer at{" "}
            <a className="text-primary underline" href={`mailto:${LEGAL.grievanceEmail}?subject=Delete%20my%20${encodeURIComponent(LEGAL.brand)}%20account`}>
              {LEGAL.grievanceEmail}
            </a>{" "}
            from the email address on the account (or give your username), with the subject &quot;Delete my {LEGAL.brand} account&quot; and your firm&apos;s name. We confirm with your firm before we delete, because the account is part of its team.
          </>,
        ]}
      />

      <H2>3. What is deleted</H2>
      <UL
        items={[
          "Your sign-in: email or username, password (stored only as a salted hash), two-factor settings and every signed-in session, so no device can use the account again.",
          "Your personal account details: phone, photo and signature image, and the devices registered for notifications.",
          "Preferences kept for you, such as saved filters and dashboard choices.",
        ]}
      />

      <H2>4. What is kept, and why</H2>
      <P>
        The work you did for your firm — its client records, the notes, calls, tasks and meetings you logged, and
        the audit trail of who changed what — belongs to the firm and is kept for as long as the law and the
        record-keeping norms that apply to distributors require. Your name stays on those records so the firm can
        show who did the work. After that period it is deleted or anonymised in line with our retention schedule
        (Privacy Policy, section 7).
      </P>

      <H2>5. Questions</H2>
      <P>
        Contact our Grievance Officer, {LEGAL.grievanceOfficer}, at{" "}
        <a className="text-primary underline" href={`mailto:${LEGAL.grievanceEmail}`}>
          {LEGAL.grievanceEmail}
        </a>
        , or write to {LEGAL.legalEntity}, {LEGAL.address}.
      </P>
    </LegalShell>
  );
}
