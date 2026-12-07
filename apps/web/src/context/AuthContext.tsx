"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import apiClient, { AUTH_UNAUTHORIZED_EVENT } from "../services/api-client";

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: string;
  roleLabel: string;
  roles: string[];
  permissions: string[];
  unitsManaged: string[];
  employeeId?: string | null;
  employeeCode?: string | null;
  unitName?: string;
  title?: string;
  code?: string;
}

export interface LoginResult {
  ok: boolean;
  error?: string;
  user?: AuthUser;
}

interface AuthContextType {
  user: AuthUser | null;
  loading: boolean;
  isAuthenticated: boolean;
  login: (email: string, password: string, options?: { remember?: boolean }) => Promise<LoginResult>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  hasRole: (roles: string | string[]) => boolean;
  can: (permission: string | string[]) => boolean;
}

const ROLE_ALIAS_MAP: Record<string, string> = {
  // Keep 5 backend roles distinct on FE (do NOT collapse Rector into SysAdmin / Unit Head into HR)
  ROLE_SYSADMIN: "SYSTEM_ADMIN",
  SYSTEM_ADMIN: "SYSTEM_ADMIN",
  SYSADMIN: "SYSTEM_ADMIN",
  ADMIN: "SYSTEM_ADMIN",
  ROLE_RECTOR: "RECTOR",
  RECTOR: "RECTOR",
  HIEUTRUONG: "RECTOR",
  ROLE_HR_OFFICER: "HR_SPECIALIST",
  ROLE_HR_SPECIALIST: "HR_SPECIALIST",
  HR_OFFICER: "HR_SPECIALIST",
  HR_SPECIALIST: "HR_SPECIALIST",
  TCHC: "HR_SPECIALIST",
  ROLE_ACCOUNTANT: "HR_SPECIALIST",
  ACCOUNTANT: "HR_SPECIALIST",
  ROLE_UNIT_HEAD: "UNIT_HEAD",
  UNIT_HEAD: "UNIT_HEAD",
  DEAN: "UNIT_HEAD",
  TRUONGKHOA: "UNIT_HEAD",
  ROLE_COUNCIL_MEMBER: "COUNCIL_MEMBER",
  COUNCIL_MEMBER: "COUNCIL_MEMBER",
  ROLE_EMPLOYEE: "LECTURER",
  EMPLOYEE: "LECTURER",
  LECTURER: "LECTURER",
  CBGV: "LECTURER",
};

const ROLE_PRIORITY = [
  "SYSTEM_ADMIN",
  "RECTOR",
  "HR_SPECIALIST",
  "UNIT_HEAD",
  "COUNCIL_MEMBER",
  "LECTURER",
];

const ROLE_LABEL_MAP: Record<string, { roleLabel: string; title: string }> = {
  SYSTEM_ADMIN: { roleLabel: "Quản trị hệ thống", title: "Quản trị viên hệ thống" },
  RECTOR: { roleLabel: "Ban Giám hiệu", title: "Hiệu trưởng / Ban Giám hiệu" },
  HR_SPECIALIST: { roleLabel: "Quản lý Nhân sự - Tiền lương", title: "Chuyên viên Nhân sự - Tiền lương" },
  UNIT_HEAD: { roleLabel: "Trưởng đơn vị", title: "Trưởng khoa / Trưởng đơn vị" },
  COUNCIL_MEMBER: { roleLabel: "Thành viên Hội đồng", title: "Thành viên Hội đồng" },
  LECTURER: { roleLabel: "Nhân sự / Giảng viên", title: "Giảng viên / Cán bộ" },
};

export function normalizeRoleCode(roleCode: string): string {
  const key = roleCode.trim().toUpperCase();
  return ROLE_ALIAS_MAP[key] || key;
}

function resolvePrimaryRole(roles: string[]): string {
  const normalized = roles.map(normalizeRoleCode);
  for (const candidate of ROLE_PRIORITY) {
    if (normalized.includes(candidate)) {
      return candidate;
    }
  }
  return normalized[0] || "LECTURER";
}

function mapBackendUserToAuthUser(raw: any): AuthUser {
  const rawRoles: string[] = Array.isArray(raw?.roles)
    ? raw.roles
    : raw?.role
      ? [String(raw.role)]
      : [];
  const primaryRole = resolvePrimaryRole(rawRoles);
  const meta = ROLE_LABEL_MAP[primaryRole] || ROLE_LABEL_MAP.LECTURER;

  return {
    id: String(raw?.id || ""),
    email: String(raw?.email || ""),
    fullName: String(raw?.fullName || raw?.email || "Cán bộ DAU"),
    role: primaryRole,
    roleLabel: raw?.roleLabel || meta.roleLabel,
    roles: rawRoles.length > 0 ? rawRoles : [primaryRole],
    permissions: Array.isArray(raw?.permissions) ? raw.permissions : [],
    unitsManaged: Array.isArray(raw?.unitsManaged) ? raw.unitsManaged : [],
    employeeId: raw?.employeeId ?? null,
    employeeCode: raw?.employeeCode ?? null,
    code: raw?.employeeCode ?? raw?.code ?? undefined,
    unitName: raw?.unitName ?? undefined,
    title: raw?.title || meta.title,
  };
}

const STORAGE_KEY = "bahau_auth_user";

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  isAuthenticated: false,
  login: async () => ({ ok: false, error: "AuthProvider chưa được khởi tạo." }),
  logout: async () => {},
  refreshUser: async () => {},
  hasRole: () => false,
  can: () => false,
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const authEpochRef = useRef(0);
  const authMutationQueue = useRef(Promise.resolve());

  const queueAuthMutation = useCallback(<T,>(mutate: () => Promise<T>): Promise<T> => {
    const result = authMutationQueue.current.then(mutate);
    authMutationQueue.current = result.then(() => undefined, () => undefined);
    return result;
  }, []);

  const clearCachedUser = useCallback(() => {
    setUser(null);
    if (typeof window === "undefined") return;
    try {
      localStorage.removeItem(STORAGE_KEY);
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore storage cleanup errors
    }
  }, []);

  const persistUser = useCallback(
    (nextUser: AuthUser | null) => {
      if (!nextUser) {
        clearCachedUser();
        return;
      }
      setUser(nextUser);
    },
    [clearCachedUser]
  );

  const refreshUser = useCallback(async () => {
    const epoch = ++authEpochRef.current;
    const res = await apiClient.auth.getMe();
    if (epoch !== authEpochRef.current) return;

    if (res.ok && res.data?.user) {
      const mapped = mapBackendUserToAuthUser(res.data.user);
      // Enrich unitName/title if employee profile is accessible
      if (mapped.employeeId && !mapped.unitName) {
        const profileRes = await apiClient.employees.getMyProfile().catch(() => null);
        if (epoch !== authEpochRef.current) return;
        if (profileRes?.ok && profileRes.data) {
          if (profileRes.data.primaryUnitName) {
            mapped.unitName = profileRes.data.primaryUnitName;
          }
          if (profileRes.data.primaryPositionName) {
            mapped.title = profileRes.data.primaryPositionName;
          }
        }
      }
      persistUser(mapped);
      return;
    }

    if (res.status === 401) {
      apiClient.setSessionId(null);
      persistUser(null);
    }
  }, [persistUser]);

  useEffect(() => {
    let active = true;

    const bootstrapSession = async () => {
      const epoch = ++authEpochRef.current;
      try {
        const res = await apiClient.auth.getMe();
        if (!active || epoch !== authEpochRef.current) return;

        if (res.ok && res.data?.user) {
          const mapped = mapBackendUserToAuthUser(res.data.user);
          if (mapped.employeeId) {
            const profileRes = await apiClient.employees.getMyProfile().catch(() => null);
            if (!active || epoch !== authEpochRef.current) return;
            if (profileRes?.ok && profileRes.data) {
              if (profileRes.data.primaryUnitName) {
                mapped.unitName = profileRes.data.primaryUnitName;
              }
              if (profileRes.data.primaryPositionName) {
                mapped.title = profileRes.data.primaryPositionName;
              }
            }
          }
          persistUser(mapped);
        } else {
          if (res.status === 401) {
            apiClient.setSessionId(null);
          }
          // Never hydrate unverified roles/permissions from localStorage on failed /auth/me
          persistUser(null);
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    bootstrapSession();

    const handleUnauthorized = () => {
      if (active) {
        authEpochRef.current += 1;
        persistUser(null);
        setLoading(false);
      }
    };

    if (typeof window !== "undefined") {
      window.addEventListener(AUTH_UNAUTHORIZED_EVENT, handleUnauthorized);
    }

    return () => {
      active = false;
      if (typeof window !== "undefined") {
        window.removeEventListener(AUTH_UNAUTHORIZED_EVENT, handleUnauthorized);
      }
    };
  }, [persistUser]);

  const login = useCallback(
    (
      email: string,
      password: string,
      options?: { remember?: boolean }
    ): Promise<LoginResult> => queueAuthMutation(async () => {
      const normalizedEmail = email.trim().toLowerCase();
      if (!normalizedEmail || !password) {
        return { ok: false, error: "Vui lòng nhập đầy đủ Email và Mật khẩu." };
      }

      const epoch = ++authEpochRef.current;
      const remember = options?.remember ?? true;
      const res = await apiClient.auth.login(normalizedEmail, password, remember);
      if (epoch !== authEpochRef.current) {
        return { ok: false, error: "Phiên đăng nhập đã bị thay đổi. Vui lòng thử lại." };
      }

      if (!res.ok || !res.data?.user) {
        return {
          ok: false,
          error: res.error || "Email hoặc mật khẩu không chính xác.",
        };
      }

      const mapped = mapBackendUserToAuthUser(res.data.user);
      persistUser({ ...mapped });
      if (mapped.employeeId) {
        const profileRes = await apiClient.employees.getMyProfile().catch(() => null);
        if (epoch !== authEpochRef.current) {
          return { ok: false, error: "Phiên đăng nhập đã bị thay đổi." };
        }
        if (profileRes?.ok && profileRes.data) {
          if (profileRes.data.primaryUnitName) {
            mapped.unitName = profileRes.data.primaryUnitName;
          }
          if (profileRes.data.primaryPositionName) {
            mapped.title = profileRes.data.primaryPositionName;
          }
        }
      }

      persistUser(mapped);
      setLoading(false);
      return { ok: true, user: mapped };
    }),
    [persistUser, queueAuthMutation]
  );

  const logout = useCallback(async () => {
    authEpochRef.current += 1;
    persistUser(null);
    await queueAuthMutation(async () => {
      authEpochRef.current += 1;
      persistUser(null);
      try {
        await apiClient.auth.logout();
      } catch (e) {
        console.warn("Logout error", e);
      }
    });
  }, [persistUser, queueAuthMutation]);

  const hasRole = useCallback(
    (targetRoles: string | string[]): boolean => {
      if (!user) return false;
      const targets = (Array.isArray(targetRoles) ? targetRoles : [targetRoles]).map(
        normalizeRoleCode
      );
      if (targets.length === 0) return true;
      const userRoles = new Set([
        normalizeRoleCode(user.role),
        ...(user.roles || []).map(normalizeRoleCode),
      ]);
      return targets.some((role) => userRoles.has(role));
    },
    [user]
  );

  const can = useCallback(
    (permission: string | string[]): boolean => {
      if (!user) return false;
      const required = Array.isArray(permission) ? permission : [permission];
      if (required.length === 0) return true;
      return required.some((perm) => user.permissions.includes(perm));
    },
    [user]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isAuthenticated: !!user,
        login,
        logout,
        refreshUser,
        hasRole,
        can,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
