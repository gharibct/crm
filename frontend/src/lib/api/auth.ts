import { useMutation, useQuery } from "@tanstack/react-query";

import { api } from "./client";
import type { SessionUser } from "@/stores/session";

// Matches backend/app/schemas/enums.py's RoleCode.
export const ROLE_CODES = [
  "ADMIN",
  "SALES_HEAD",
  "SALES_MANAGER",
  "SALESPERSON",
  "PRESALES",
  "DELIVERY",
  "FINANCE",
  "LEGAL",
] as const;
export type RoleCode = (typeof ROLE_CODES)[number];

// Mirrors SELLING_ROLES / ASSIGNING_ROLES / OVERSIGHT_ROLES in backend/app/api/deps.py.
// The server enforces them; these only decide what the UI enables.
export const SELLING_ROLES: readonly RoleCode[] = ["ADMIN", "SALES_HEAD", "SALES_MANAGER", "SALESPERSON"];
export const ASSIGNING_ROLES: readonly RoleCode[] = ["ADMIN", "SALES_HEAD", "SALES_MANAGER"];
export const OVERSIGHT_ROLES: readonly RoleCode[] = ["ADMIN", "SALES_HEAD"];
/** Register historical customer orders (mirrors ORDER_OVERSIGHT_ROLES in api/deps.py). */
export const HISTORICAL_ORDER_ROLES: readonly RoleCode[] = ["ADMIN", "SALES_HEAD", "FINANCE"];

// Matches backend Settings.auth_type (app/core/config.py).
export type AuthType = "no_password" | "password" | "entra";

// Lets the login page know which login UI to render without a rebuild; see
// GET /auth/config in backend/app/api/v1/endpoints/auth.py.
export function useAuthConfig() {
  return useQuery({
    queryKey: ["auth-config"],
    queryFn: () => api.get<{ auth_type: AuthType }>("/auth/config"),
    staleTime: Infinity,
  });
}

// auth_type="no_password": the identifier (ldap_username or email) just has to
// resolve to an active user, `password` is ignored. auth_type="password": the
// identifier + a local password are both checked. Disabled server-side once
// auth_type="entra".
export function useLogin() {
  return useMutation({
    mutationFn: ({ identifier, password }: { identifier: string; password?: string }) =>
      api.post<SessionUser>("/auth/login", { identifier, password: password ?? "" }),
  });
}

// Fetches the current session from the backend's session cookie. Used after the
// Entra redirect lands back in the app (see app/login/callback), since that flow
// never goes through useLogin()'s response body.
export function useMe(enabled: boolean) {
  return useQuery({
    queryKey: ["auth-me"],
    queryFn: () => api.get<SessionUser>("/auth/me"),
    enabled,
    retry: false,
  });
}

export function useLogout() {
  return useMutation({
    mutationFn: () => api.post<{ logout_url: string | null }>("/auth/logout"),
  });
}

// Mirrors PASSWORD_MIN_LENGTH in backend/app/schemas/users.py.
export const PASSWORD_MIN_LENGTH = 8;

// Self-service local-password change, offered in the profile menu. Only available
// under auth_type="password" (the backend re-checks and 403s otherwise).
export function useChangePassword() {
  return useMutation({
    mutationFn: (body: { current_password: string; new_password: string }) =>
      api.post<void>("/auth/change-password", body),
  });
}
