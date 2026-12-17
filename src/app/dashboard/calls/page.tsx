import { redirect } from "next/navigation";

/** Calls have no list of their own: the activity log shows every call and visit. */
export default function CallsIndex() {
  redirect("/dashboard/activities?kind=call");
}
