import { PolicyRegister } from "@/components/insurance/PolicyRegister";
import { toOnePolicyList } from "@/lib/insurance/one-policy-list";

export const dynamic = "force-dynamic";

/** General Insurance: every policy that is not life — health, motor, fire and the rest. */
export default async function GeneralInsurancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  await toOnePolicyList("general", sp);
  return <PolicyRegister sp={sp} segment="general" />;
}
