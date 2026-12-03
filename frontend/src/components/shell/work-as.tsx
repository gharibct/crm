"use client";

import { useRouter } from "next/navigation";
import { Briefcase } from "lucide-react";

import { NativeSelect } from "@/components/ui/native-select";
import { useFetchRoleDetail } from "@/lib/api/roles";
import { useRoles } from "@/lib/api/users";
import { homeRouteFor } from "@/lib/menu-config";
import { roleDisplayName } from "@/lib/role-labels";
import { useCan, useSession } from "@/stores/session";

/** "Work as" for role administrators: pick any active role and the menu previews that role's permissions. Only the
 *  menu changes; actions, data visibility and the Home layout stay the signed-in user's own. Sits at the top of the
 *  sidebar, above the Dashboards group (the redesign has no top header; user decision 2026-11-23). Hidden on the
 *  icon rail, where a select cannot fit: expand the sidebar to switch. */
export function WorkAs({ rail = false }: { rail?: boolean }) {
  const user = useSession((s) => s.user);
  const workContext = useSession((s) => s.workContext);
  const setWorkContext = useSession((s) => s.setWorkContext);
  const canPreview = useCan("admin.roles");
  const roles = useRoles();
  const fetchRole = useFetchRoleDetail();
  const router = useRouter();
  if (!user || !canPreview || rail) return null;

  const onWorkAs = async (roleId: string) => {
    if (roleId === user.role.id) {
      setWorkContext(null);
      router.push(homeRouteFor(user.permissions));
      return;
    }
    const role = await fetchRole(roleId);
    setWorkContext({ roleId: role.id, roleName: role.name, permissions: role.permissions });
    router.push(homeRouteFor(role.permissions));
  };

  return (
    <label className="flex flex-col gap-1 px-1.5 pb-3">
      <span className="flex items-center gap-1.5 text-xs font-medium text-ink-muted">
        <Briefcase className="size-3.5" aria-hidden />
        Work as
      </span>
      <NativeSelect
        aria-label="Work as"
        value={workContext?.roleId ?? user.role.id}
        onChange={(e) => void onWorkAs(e.target.value)}
        className="rounded-control text-sm font-medium text-ink"
      >
        {(roles.data ?? [])
          .filter((r) => r.is_active || r.id === user.role.id)
          .map((r) => (
            <option key={r.id} value={r.id}>
              {r.id === user.role.id ? `${roleDisplayName(r)} (me)` : roleDisplayName(r)}
            </option>
          ))}
      </NativeSelect>
    </label>
  );
}
