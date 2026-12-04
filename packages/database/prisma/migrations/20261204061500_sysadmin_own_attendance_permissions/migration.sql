-- Grant personal attendance self-service permissions to ROLE_SYSADMIN
-- so system administrators with linked employee dossiers (e.g. DAU190001)
-- can view their own attendance and punch in/out without RBAC errors.
INSERT INTO "role_permissions" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'ROLE_SYSADMIN'
  AND p."code" IN ('attendance:view_own', 'attendance:punch_own')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
