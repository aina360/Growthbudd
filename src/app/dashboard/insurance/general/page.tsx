import { PolicyRegister } from "@/components/insurance/PolicyRegister";

export const dynamic = "force-dynamic";

/** General Insurance: every policy that is not life — health, motor, fire and the rest. */
export default async function GeneralInsurancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  return <PolicyRegister sp={await searchParams} segment="general" />;
}
