// Roles are configuration (Role Management): their names come from the API (roles.name), so nothing is
// hard-coded here. Kept as the one place that turns a role into display text.
export function roleDisplayName(role: { code: string; name: string }): string {
  return role.name || role.code;
}
