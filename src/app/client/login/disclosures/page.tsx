/** /client/login/disclosures — the firm's disclosures for someone who has not signed in. */
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Card, CardBody } from "@/components/ui/Card";
import { DisclosureText, FirmMark, RegulatoryFooter } from "@/components/client-portal/Chrome";
import { loginFirm } from "@/lib/client-portal/login-firm";

export const dynamic = "force-dynamic";
export const metadata = { title: { absolute: "Disclosures" } };

export default async function LoginDisclosuresPage({ searchParams }: { searchParams: Promise<{ firm?: string }> }) {
  const found = await loginFirm((await searchParams).firm);
  if (!found) redirect("/client/login");
  const { firm, logoUrl, themeCss } = found;
  const self = `/client/login/disclosures?firm=${firm.id}`;
  return (
    <main className="flex min-h-screen flex-col bg-secondary/40">
      {themeCss ? <style dangerouslySetInnerHTML={{ __html: themeCss }} /> : null}
      <div className="mx-auto w-full max-w-3xl flex-1 space-y-6 px-4 py-8">
        <FirmMark firm={{ name: firm.name, logoUrl }} />
        <Link href={`/client/login?firm=${firm.id}`} className="inline-flex min-h-6 items-center gap-1.5 text-sm font-medium text-primary hover:underline">
          <ArrowLeft className="size-4" aria-hidden /> Back to sign in
        </Link>
        <h1 className="text-xl font-semibold tracking-tight">Disclosures</h1>
        <Card>
          <CardBody className="space-y-3 pt-5 text-sm leading-relaxed"><DisclosureText firm={firm} /></CardBody>
        </Card>
      </div>
      <RegulatoryFooter firm={firm} disclosuresHref={self} />
    </main>
  );
}
