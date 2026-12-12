-- Seed the five atomic Admin Panel v1 permissions assigned exclusively to the `admin` role.
-- See docs/adr/0003-multi-role-rbac-permissions.md and docs/adr/0004-admin-panel-security-boundary.md.

INSERT INTO public.role_permissions (role_id, permission)
VALUES
  ('admin', 'admin:access'),
  ('admin', 'users:read'),
  ('admin', 'users:delete'),
  ('admin', 'publications:read_all'),
  ('admin', 'storage:read')
ON CONFLICT (role_id, permission) DO NOTHING;
