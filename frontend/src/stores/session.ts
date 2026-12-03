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
};

/** Top-bar "Work as" (role administrators): the role whose menu is previewed. Only the menu changes; actions,
 *  data and the Home layout stay the signed-in user's own. */
export type WorkContext = { roleId: string; roleName: string; permissions: string[] };

type SessionState = {
  user: SessionUser | null;
  // Cleared on sign-in and sign-out so a persisted choice never leaks into a different login.
  workContext: WorkContext | null;
  signIn: (user: SessionUser) => void;
  signOut: () => void;
  setWorkContext: (context: WorkContext | null) => void;
};

// Client cache of "who is signed in" for rendering and routing only. The server
// session cookie is the real credential; a 401 clears this (see lib/api/client.ts).
export const useSession = create<SessionState>()(
  persist(
    (set) => ({
      user: null,
      workContext: null,
      signIn: (user) => set({ user, workContext: null }),
      signOut: () => set({ user: null, workContext: null }),
      setWorkContext: (workContext) => set({ workContext }),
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

/** The permissions whose menu applies right now: the previewed "Work as" role's, else the user's own. */
export function useMenuPermissions(): readonly string[] {
  const own = usePermissions();
  const preview = useSession((s) => s.workContext?.permissions);
  return preview ?? own;
}
