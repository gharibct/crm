"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

import { SESSION_STORAGE_KEY } from "@/lib/app-config";
import type { RoleCode } from "@/lib/api/auth";

export type SessionRole = {
  id: string;
  code: RoleCode;
  name: string;
  description: string | null;
};

// Mirrors backend UserSessionRead. Add per-user scope ids here (and in the
// backend schema) when the domain needs them.
export type SessionUser = {
  id: string;
  ldap_username: string;
  full_name: string;
  email: string;
  role: SessionRole;
};

type SessionState = {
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

export function useRole(): RoleCode | undefined {
  return useSession((s) => s.user?.role.code);
}
