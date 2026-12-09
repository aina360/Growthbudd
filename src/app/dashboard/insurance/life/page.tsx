import { PolicyRegister } from "@/components/insurance/PolicyRegister";

export const dynamic = "force-dynamic";

/** Life Insurance: term, ULIP, endowment, money-back and other life policies. */
export default async function LifeInsurancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  return <PolicyRegister sp={await searchParams} segment="life" />;
}
