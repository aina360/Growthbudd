/**
 * /client/login — a firm's clients sign in with a code sent to their
 * registered mobile or email (lib/client-portal). The page wears the firm's
 * own logo and colours, as its staff login does.
 */
import Link from "next/link";
import { redirect } from "next/navigation";
import { FileText, Link2, LockKeyhole, PieChart, Target } from "lucide-react";
import { loginFirm } from "@/lib/client-portal/login-firm";
import { readClientSession } from "@/lib/client-portal/session";
import { smsOtpConfig } from "@/lib/onboarding/mobile-otp";
import { ClientLoginForm } from "@/components/client-portal/ClientLoginForm";
import { RegulatoryFooter } from "@/components/client-portal/Chrome";

export const dynamic = "force-dynamic";
export const metadata = { title: { absolute: "Sign in to your investments" } };

const POINTS = [
  { icon: PieChart, text: "Portfolio and transactions" },
  { icon: Target, text: "Goals and your progress" },
  { icon: FileText, text: "Valuation and tax reports" },
];

export default async function ClientLoginPage({ searchParams }: { searchParams: Promise<{ firm?: string }> }) {
  if (await readClientSession()) redirect("/client");
  const found = await loginFirm((await searchParams).firm);
  const firm = found?.firm ?? null;
  // A code can only be texted once the SMS template is set up; offering the mobile before that is a code that never comes.
  const mobile = !!smsOtpConfig() || process.env.NODE_ENV !== "production";

  return (
    <main className="flex min-h-screen flex-col bg-background">
      {found?.themeCss ? <style dangerouslySetInnerHTML={{ __html: found.themeCss }} /> : null}
      <div className="flex flex-1 flex-col lg:grid lg:grid-cols-2">
        <section className="sidebar-brand relative overflow-hidden px-6 pb-20 pt-8 lg:flex lg:flex-col lg:justify-center lg:p-16">
          <div aria-hidden className="absolute -right-24 -top-24 size-72 rounded-full bg-white/5" />
          <div aria-hidden className="absolute -bottom-32 -left-20 hidden size-96 rounded-full bg-white/5 lg:block" />
          <div className="relative mx-auto w-full max-w-md space-y-5 lg:space-y-8">
            {firm ? <FirmBadge name={firm.name} logoUrl={found!.logoUrl} /> : null}
            <h1 className="text-balance text-2xl font-semibold leading-tight tracking-tight lg:text-4xl">Your investments, in one place</h1>
            <ul className="hidden space-y-4 lg:block">
              {POINTS.map(({ icon: Icon, text }) => (
                <li key={text} className="flex items-center gap-3 text-base">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-white/10"><Icon className="size-4" aria-hidden /></span>
                  {text}
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="relative flex flex-1 items-start justify-center px-4 pb-10 lg:items-center lg:bg-secondary/40 lg:py-16">
          <div className="-mt-12 w-full max-w-md rounded-2xl border bg-card p-6 shadow-lg sm:p-8 lg:mt-0">
            {!firm ? (
              <Notice icon={Link2} title="Open your sign-in link">
                <p>Use the link your mutual fund distributor sent you. It opens your firm&apos;s own sign-in page.</p>
                <p>Can&apos;t find it? Ask your relationship manager to send it again.</p>
              </Notice>
            ) : !firm.enabled ? (
              <Notice icon={LockKeyhole} title="Client login is not open yet">
                <p>{firm.name} has not switched it on. Your relationship manager can share your statements until then.</p>
              </Notice>
            ) : (
              <ClientLoginForm firmId={firm.id} firmName={firm.name} mobile={mobile} />
            )}
          </div>
        </section>
      </div>
      {firm ? (
        <RegulatoryFooter firm={firm} disclosuresHref={`/client/login/disclosures?firm=${firm.id}`} />
      ) : (
        <p className="border-t bg-card px-4 py-4 text-center text-xs text-muted-foreground">
          Work at the firm? <Link href="/login" className="font-medium text-primary hover:underline">Team login</Link>
        </p>
      )}
    </main>
  );
}

function FirmBadge({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      {logoUrl ? (
        <span className="shrink-0 rounded-xl bg-white px-3 py-2 shadow-sm">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logoUrl} alt="" className="h-9 w-auto max-w-40 object-contain lg:h-11" />
        </span>
      ) : (
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/15 text-lg font-semibold">{name.slice(0, 1).toUpperCase()}</span>
      )}
      <span className="min-w-0 text-base font-medium leading-snug lg:text-lg">{name}</span>
    </div>
  );
}

function Notice({ icon: Icon, title, children }: { icon: typeof Link2; title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-4">
      <span className="grid size-11 place-items-center rounded-xl bg-primary/10 text-primary"><Icon className="size-5" aria-hidden /></span>
      <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
      <div className="space-y-2 text-sm leading-relaxed text-muted-foreground">{children}</div>
    </div>
  );
}
