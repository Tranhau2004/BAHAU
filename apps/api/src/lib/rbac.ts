import type { AuthUser } from "@bahau/contracts";

type RoleBearer = Pick<AuthUser, "roles"> | { roles?: string[] | null } | null | undefined;

function roleList(user: RoleBearer): string[] {
  return Array.isArray(user?.roles) ? user!.roles! : [];
}

/** Technical system administrator — user/role admin, outbox, metrics only. */
export function isSysAdmin(user: RoleBearer): boolean {
  return roleList(user).includes("ROLE_SYSADMIN");
}

/** Business HR officer. */
export function isHrOfficer(user: RoleBearer): boolean {
  return roleList(user).includes("ROLE_HR_OFFICER");
}

/** Ban Giám hiệu. */
export function isRector(user: RoleBearer): boolean {
  return roleList(user).includes("ROLE_RECTOR");
}

/** HR or Rector — school-wide business access (NOT SysAdmin). */
export function isHrOrRector(user: RoleBearer): boolean {
  return isHrOfficer(user) || isRector(user);
}

/** Alias used at former isGlobalHR call sites that incorrectly included SysAdmin. */
export function isBusinessGlobal(user: RoleBearer): boolean {
  return isHrOrRector(user);
}

export function hasAnyRole(user: RoleBearer, roles: string[]): boolean {
  const set = new Set(roleList(user));
  return roles.some((r) => set.has(r));
}
