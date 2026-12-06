"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

import { SESSION_STORAGE_KEY } from "@/lib/app-config";

export type SessionRole = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  is_active: boolean;
};

export type UserType = "SALES" | "CORPORATE";

// Mirrors backend UserSessionRead: the role and its permissions (core/permissions.py) decide what the UI offers;
// the place in the reporting hierarchy picks default views. The server checks every request.
export type SessionUser = {
  id: string;
  ldap_username: string;
  full_name: string;
  email: string;
  role: SessionRole;
  permissions: string[];
  user_type: UserType | null;
  sales_org_id: string | null;
  reports_to_id: string | null;
  is_org_head: boolean;
  has_reportees: boolean;
  whole_org: boolean;
  /** "Work as" (testing / support): the signed-in user may act as another user. */
  can_work_as: boolean;
  /** Who signed in, while working as this user; null when working as themselves. */
  signed_in_user: { id: string; full_name: string } | null;
};

type SessionState = {
  // While working as someone ("Work as"), this is that user: the server runs every request as them.
  user: SessionUser | null;
  signIn: (user: SessionUser) => void;
  signOut: () => void;
};

// Client cache of "who is signed in" for rendering and routing only. The server
// session cookie is the real credential; a 401 clears this (see lib/api/client.ts).
export const useSession = create<SessionState>()(
  persist(
    (set) => ({
      user: null,
      signIn: (user) => set({ user }),
      signOut: () => set({ user: null }),
    }),
    { name: SESSION_STORAGE_KEY }
  )
);

const NONE: readonly string[] = [];

/** The signed-in user's own permissions (what they may do). */
export function usePermissions(): readonly string[] {
  return useSession((s) => s.user?.permissions ?? NONE);
}

/** Whether the signed-in user's role has the permission. The server enforces it; this only enables the UI. */
export function useCan(permission: string): boolean {
  return useSession((s) => !!s.user?.permissions?.includes(permission));
}
