import { redirect } from "next/navigation";

// The Sales Initiative list was split into Leads and Opportunities (decision 2026-11-27).
export default function LegacyInitiativesPage() {
  redirect("/opportunities");
}
