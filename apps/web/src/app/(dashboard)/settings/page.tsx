import { redirect } from "next/navigation";

/** The breadcrumb links to /settings; there is no index page, so land on the first one. */
export default function SettingsIndex() {
  redirect("/settings/profile");
}
