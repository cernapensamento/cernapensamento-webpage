---
status: accepted
---

# Provider-agnostic `StorageAdminAdapter` with cursor pagination and capability flags

While every SQL-backed table in the Admin Panel (`users`, `publications`, `comments`, `tags`) uses offset pagination (`?page=N`) with exact counts and `ILIKE` search, `/[lang]/admin/storage` is intentionally abstracted behind a `StorageAdminAdapter` interface with **opaque cursor pagination** (`?cursor=<opaque>`) and explicit **`capabilities` flags** (`supportsSort`, `supportsSearch`).

We anticipate migrating Cerna's media storage from Supabase Storage to Cloudflare R2 to eliminate egress constraints. R2's S3-compatible `ListObjectsV2` API supports prefix filtering and continuation-token cursors, but does not support SQL offset pagination, server-side sorting by size/date, or arbitrary substring search. In v1, the Supabase adapter backs `StorageAdminAdapter` with read-only `SECURITY DEFINER` RPCs over `storage.objects` (`supportsSort: true`, `supportsSearch: true`, keyset cursors); when migrating to R2, swapping the adapter sets `supportsSort: false, supportsSearch: false` and the Admin UI automatically hides unsupported controls without rewriting the page or URL contract.

## Considered Options

- **Direct Supabase `storage.objects` queries with offset pagination matching the other admin tables:** Rejected because it would couple the Admin Storage UI, URL contract (`?page=`), and sort/search controls to PostgreSQL-only features, forcing a UI rewrite during the R2 migration.
- **Calling Supabase Storage HTTP `.list()` recursively:** Rejected because folder-by-folder HTTP listing causes N+1 requests and cannot compute aggregate bucket/category byte totals efficiently.

## Consequences

- `/[lang]/admin/storage` uses `?cursor=` (`Next` / `Back to start`) rather than numbered `?page=` links, which is deliberate and must not be "simplified" into offset pagination.
- Images in `/[lang]/admin/storage` are not eagerly rendered as thumbnails in v1 (zero-egress-by-default metadata rows with on-demand Preview/Open); inline thumbnails can be enabled later behind the adapter/UI once media is served from R2.
