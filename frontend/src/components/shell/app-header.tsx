"use client";

import { LayoutGrid } from "lucide-react";

import { APP_NAME, APP_TAGLINE } from "@/lib/app-config";
import { roleDisplayName } from "@/lib/role-labels";
import { useSession } from "@/stores/session";
import { NotificationsBell } from "@/components/shell/notifications-bell";
import { ProfileMenu } from "@/components/shell/profile-menu";

export function AppHeader() {
  const user = useSession((s) => s.user);

  return (
    <header className="flex h-16 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-5">
      <div className="flex items-center gap-3">
        <div className="flex size-8 items-center justify-center rounded-lg bg-[#1a4a7a] text-white">
          <LayoutGrid className="size-4" />
        </div>
        <div className="flex flex-col leading-tight">
          <span className="text-xl font-bold tracking-tight text-[#1a4a7a]">{APP_NAME}</span>
          <span className="hidden text-[11px] font-medium text-slate-500 sm:block">{APP_TAGLINE}</span>
        </div>
      </div>

      {user ? (
        <div className="flex items-center gap-5">
          <NotificationsBell />
          <div className="flex items-center gap-3">
            <span className="text-sm font-bold text-slate-800">
              {user.full_name} · {roleDisplayName(user.role)}
            </span>
            <ProfileMenu />
          </div>
        </div>
      ) : null}
    </header>
  );
}
