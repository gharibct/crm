"use client";

import { History, MoreHorizontal } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

// The record header's ⋯ menu (account and contact records). Change status, Copy link and Delete were taken out (user decision 2026-11-24):
// Make inactive / Reactivate are on the bottom action bar, and deletion isn't offered on screen (the API keeps
// DELETE for Administrators). Only the change history (the old Audit tab, review item 11) is left.

export function AccountMoreMenu({ onShowHistory }: { onShowHistory: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon-lg" aria-label="More actions" title="Change history">
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem onSelect={onShowHistory}>
          <History className="size-4" />
          Change history
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
