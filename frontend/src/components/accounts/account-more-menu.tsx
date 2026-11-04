"use client";

import { CheckCircle2, History, Link2, MoreHorizontal, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

// Review items 9 and 11: Change status, the change history (the old Audit tab) and Delete live
// here, away from the primary action. Unavailable items stay listed, disabled, with the reason
// underneath (menu items can't show a hover title), as on the initiative page.

type Item = { key: string; label: string; icon: React.ReactNode; reason: string | null; run: () => void; destructive?: boolean };

export function AccountMoreMenu({
  statusReason,
  deleteReason,
  onChangeStatus,
  onShowHistory,
  onDelete,
}: {
  statusReason: string | null;
  deleteReason: string | null;
  onChangeStatus: () => void;
  onShowHistory: () => void;
  onDelete: () => void;
}) {
  const copyLink = () => {
    navigator.clipboard.writeText(window.location.href).then(
      () => toast.success("Link copied."),
      () => toast.error("Couldn't copy the link.")
    );
  };
  const items: Item[] = [
    { key: "status", label: "Change status", icon: <CheckCircle2 className="size-4" />, reason: statusReason, run: onChangeStatus },
    { key: "history", label: "Change history", icon: <History className="size-4" />, reason: null, run: onShowHistory },
    { key: "copy", label: "Copy link", icon: <Link2 className="size-4" />, reason: null, run: copyLink },
  ];
  const row = (it: Item) => (
    <DropdownMenuItem
      key={it.key}
      variant={it.destructive ? "destructive" : "default"}
      disabled={!!it.reason}
      onSelect={it.run}
      className="flex-col items-start gap-0.5"
    >
      <span className="flex items-center gap-2">
        {it.icon}
        {it.label}
      </span>
      {it.reason ? <span className="pl-6 text-xs font-normal text-ink-muted">{it.reason}</span> : null}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon-lg" aria-label="More actions" title="Change status, change history, delete">
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        {items.map(row)}
        <DropdownMenuSeparator />
        {row({ key: "delete", label: "Delete account…", icon: <Trash2 className="size-4" />, reason: deleteReason, run: onDelete, destructive: true })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
