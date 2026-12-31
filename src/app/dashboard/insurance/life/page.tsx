import { PolicyRegister } from "@/components/insurance/PolicyRegister";
import { toOnePolicyList } from "@/lib/insurance/one-policy-list";

export const dynamic = "force-dynamic";

/** Life Insurance: term, ULIP, endowment, money-back and other life policies. */
export default async function LifeInsurancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  await toOnePolicyList("life", sp);
  return <PolicyRegister sp={sp} segment="life" />;
}
