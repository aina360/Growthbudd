import { ModuleTabs } from "@/components/common/ModuleTabs";

/** Trainings · By person — for those who keep the record. */
export function TrainingTabs() {
  return <ModuleTabs tabs={[{ href: "/dashboard/trainings", label: "Trainings" }, { href: "/dashboard/trainings/people", label: "By person" }]} />;
}
