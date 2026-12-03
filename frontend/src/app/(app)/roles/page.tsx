import type { Metadata } from "next";

import { RolesView } from "@/components/access/roles-view";

export const metadata: Metadata = {
  title: "Role Management",
};

export default function RolesPage() {
  return <RolesView />;
}
