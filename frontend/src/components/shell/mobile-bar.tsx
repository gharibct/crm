"use client";

import Link from "next/link";
import { LayoutGrid, Menu, Sparkles } from "lucide-react";

import { ProfileMenu } from "@/components/shell/profile-menu";
import { useAssistantAvailable } from "@/hooks/use-assistant-available";
import { APP_NAME } from "@/lib/app-config";
import { useUi } from "@/stores/ui";

/** Phones only (<=768px, the redesign's `.m-bar`): the desktop has no top header, so on phones a 56px glass bar
 *  carries the menu button (opens the sidebar drawer), the app name and the user's menu. Sticky bars below it use
 *  `top-14` on phones, `top-0` from md up. */
export function MobileBar() {
  const open = useUi((s) => s.mobileNavOpen);
  const setOpen = useUi((s) => s.setMobileNavOpen);
  const assistant = useAssistantAvailable().available;
  return (
    <div className="sticky top-0 z-50 flex h-14 items-center gap-3 border-b border-line bg-glass-bar px-4 backdrop-blur-[var(--blur-bar)] md:hidden">
      <button
        type="button"
        aria-label={open ? "Close navigation" : "Open navigation"}
        aria-expanded={open}
        aria-controls="app-sidebar"
        onClick={() => setOpen(!open)}
        className="grid size-10 place-items-center rounded-control text-ink hover:bg-brand-wash"
      >
        <Menu className="size-5" />
      </button>
      <span className="flex items-center gap-2">
        <span className="grid size-7 place-items-center rounded-control bg-brand text-white">
          <LayoutGrid className="size-3.5" />
        </span>
        <span className="text-lg font-bold tracking-tight text-brand">{APP_NAME}</span>
      </span>
      <span className="flex-1" />
      {assistant ? (
        <Link href="/assistant" aria-label="Ask CRMpulse" className="grid size-10 place-items-center rounded-control text-ink hover:bg-brand-wash">
          <Sparkles className="size-5" />
        </Link>
      ) : null}
      <ProfileMenu trigger="avatar" />
    </div>
  );
}
