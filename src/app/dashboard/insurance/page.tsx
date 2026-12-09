import { PolicyRegister } from "@/components/insurance/PolicyRegister";

export const dynamic = "force-dynamic";

/** The combined register (Life and General together) — what the dashboards' links open. */
export default async function InsurancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  return <PolicyRegister sp={await searchParams} segment={null} />;
}
