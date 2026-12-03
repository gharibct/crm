import { redirect } from "next/navigation";

export default function LegacyNewInitiativePage() {
  redirect("/leads/new");
}
