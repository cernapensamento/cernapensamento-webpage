---
status: accepted
---

# Admin Panel RLS-first security boundary and Auth Admin isolation

The Admin Panel (`/[lang]/admin`) operates over production users, roles, publications, tags, comments, and media. Rather than bypassing PostgreSQL Row-Level Security with a Service Role client behind `/api/admin/*` routes, we decided to keep the Admin Panel strictly **RLS-first** and isolate privileged operations behind narrow, permission-checked boundaries:

1. **RLS-first floor for all `public` tables and `storage.objects`.** Every admin read and mutation executes with the authenticated user's session under PostgreSQL RLS governed by ADR 0003's `has_permission(text)` function (adding 5 atomic permissions: `admin:access`, `users:read`, `users:delete`, `publications:read_all`, `storage:read`). Even if an application-layer check is missed, the database still enforces authorization.
2. **Server Components and Server Actions only (no `/api/admin/*` Route Handlers).** All v1 admin reads and mutations use Next.js Server Components and Server Actions (`src/actions/admin/...`), inheriting `src/proxy.ts`'s existing `globalMutationLimiter` (`30 req / 1 min` per IP). Edge middleware performs authentication-only redirects (`/[lang]/login`), while `/[lang]/admin/layout.tsx` enforces `admin:access` and returns `notFound()` (404) for authenticated users who lack it.
3. **Narrow `SECURITY DEFINER` RPCs for cross-schema/privileged SQL.** Operations that cannot be expressed cleanly in `public` RLS—joining `auth.users` metadata for `/[lang]/admin/users` (`admin_list_users`), querying `storage.objects` aggregates/listings, and reassigning publication authorship—live in dedicated `SECURITY DEFINER` PostgreSQL RPCs that explicitly verify `has_permission(...)` on entry.
4. **Service Role restricted to a single Auth Admin wrapper.** `SUPABASE_SERVICE_ROLE_KEY` is never used for `public` table reads/writes or user listing; it is confined to a single server-only wrapper module for Supabase Auth Admin mutations that have no SQL equivalent (`auth.admin.deleteUser`, plus `auth.admin.getUserById` only if needed for single-user flows), which re-verifies the caller's session and required permission before every call.

## Considered Options

- **Service Role client across `/api/admin/*` Route Handlers:** Rejected because a single missing authorization check in a route handler exposes the entire database, bypassing ADR 0003's DB-backed RLS guarantees and duplicating rate-limiting/transport logic.
- **Paginating `auth.admin.listUsers()` via Service Role for `/[lang]/admin/users`:** Rejected because Supabase's Auth Admin API cannot join, filter, or sort against `public.users`, `public.user_roles`, and publication/comment counts in SQL without full-scanning all auth users on every request.
- **Returning `403 Forbidden` at `/[lang]/admin`:** Rejected at the outer layout boundary in favor of `notFound()` (404) to avoid confirming the existence of the admin workspace to non-admin accounts (while still showing an in-shell access-denied state for direct hits to unpermitted sections by users who hold `admin:access`).

## Consequences

- Adding a new admin section or granting a future operational **Role** narrow access requires only RLS policies, permission constants, and a migration—never widening Service Role usage.
- Every `SECURITY DEFINER` RPC introduced for the Admin Panel is a security boundary and must enforce `has_permission(...)` internally and be covered by pgTAP / DB integration tests.
- Self-demotion (`admin` revoking their own `admin` Role) and self-deletion are enforced in Server Actions alongside ADR 0003's DB-level last-`admin` trigger.
