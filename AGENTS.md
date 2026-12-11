<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# AGENTS.md — Cerna Pensamento

Operating guide and navigation index for AI coding agents working on **Cerna Pensamento** (`https://cernapensamento.org`), a bilingual cultural journal in Galician (`gl`, default) and Spanish (`es`).

## Agent skills

### Issue tracker
Local Markdown under `.scratch/<feature-slug>/`. See `docs/agents/issue-tracker.md`.

### Triage labels
Canonical 5-role label vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs
Single-context layout (`GLOSSARY.md` at repo root + `docs/adr/`). Read `GLOSSARY.md` and relevant ADRs before exploring or editing domain code. See `docs/agents/domain.md`.

### Coding standards
Review-time standards for Next.js 16, i18n, DAL, sanitization, and UI composition live in `CODING_STANDARDS.md`.

## Architecture & Reference Docs

Consult the relevant reference doc before changing a subsystem (and keep it synced when contracts change):
- `docs/INDEX.md` — architecture overview & module map
- `docs/frontend.md` — App Router, layouts, design tokens, i18n
- `docs/editor.md` — TipTap 3, KaTeX, tables, TOC, sanitization pipeline
- `docs/backend.md` — Edge proxy (`src/proxy.ts`), Server Actions, Route Handlers
- `docs/database.md` — PostgreSQL schema, constraints, DAL, RLS, Storage, newsletter dispatches
- `docs/integrations.md` — Supabase, Upstash, Resend, Gemini AI, Sentry, AI agent Markdown
- `docs/adr/` — accepted Architecture Decision Records (e.g., `0001-monolingual-publications.md`)

Do not create `docs/issues/`, `docs/reports/`, `docs/CODEMAPS/`, or standalone protocol files; keep local visualizers (`docs/architecture.html`, `.archify/`) git-ignored.

## Core Invariants

1. **Next.js 16 async APIs:** Always await `params`, `searchParams`, `cookies()`, and `headers()`. Keep public reader pages (`/articulo/[slug]`) decoupled from `getAuthenticatedUser()` / `cookies()` to preserve ISR.
2. **Bilingual UI & Monolingual/Bilingual Publications:** Keep `src/dictionaries/gl.json` and `src/dictionaries/es.json` in strict key parity and prefix all internal links with `/${lang}/...`. Publications support both **Bilingual** (`gl` + `es`) and **Monolingual** (`gl`-only or `es`-only) publishing derived from stored JSONB keys (`@/lib/i18n/publicationLanguage`; see `docs/adr/0001-monolingual-publications.md`).
3. **DAL & Egress:** Import schema identifiers from `@/lib/db/schema` (zero magic strings). Never select full `content` in listing, archive, author, sitemap, or dashboard queries.
4. **Sanitization & Storage:** Render publication HTML in strict order (`stripIndex` → `renderMathInHtml` → `renderHeadingAnchors` → `sanitizeArticleHtml`) with editor nodes whitelisted in `ARTICLE_SANITIZER_CONFIG`. Upload via `uploadStorageImage()` (WebP) and clean up covers/inline images across all locale keys via `cleanupPublicationImages()`.

### 4.3. Data Access Layer (DAL) & Supabase Guardrails
* **Zero Magic Strings:**  
  Never hardcode table names, column names, statuses, or roles in application code. Always import identifiers from `@/lib/db/schema`:
  - Tables: `DB_TABLES.PUBLICATIONS`, `DB_TABLES.USERS`, `DB_TABLES.COMMENTS`, `DB_TABLES.TAGS`, `DB_TABLES.TAG_TRANSLATIONS`, `DB_TABLES.PUBLICATION_TAGS`.
  - Columns: `PUBLICATION_COLS`, `USER_COLS`, `COMMENT_COLS`, `TAG_COLS`, `PUBLICATION_TAG_COLS`.
  - Enums: `USER_ROLES`, `PUBLICATION_STATUSES`, `PUBLICATION_TYPES`, `EDITOR_ACTIONS`, `GUEST_PUBLICATION_LIMITS`.
* **Standard Schema Tables:**
  - `publications` (formerly `articulos`): id, slug, title, subtitle, content, cover_image_url, status, type, original_language, is_pinned, show_index, published_at, newsletter_sent_at, author_id, created_at, updated_at.
  - `users` (formerly `perfiles`): id, full_name, slug, bio, avatar_url, newsletter_subscribed, role.
  - `comments` (formerly `comentarios`): id, publication_id, author_id, content, updated_at.
  - `tags` & `tag_translations`: taxonomy tables with localized names connected to publications via `publication_tags`.
  - `newsletter_dispatches`: database-internal retry bookkeeping table used by PostgreSQL triggers (`trigger_publication_published_newsletter`), `pg_net`, and `pg_cron` (`reconcile_newsletter_dispatches()`).
* **Editorial Roles & Permissions:**
  - Roles: `reader`, `guest`, `member`, `founder`, `admin`.
  - Direct Publishing: Only `founder` and `admin` can directly publish (`status = 'published'`).
  - Editorial Review: Submissions from `member` and `guest` enter review (`status = 'in_review'`).
  - Approval Authority: `founder` and `admin` have rights to review, approve, or reject submissions in review.
  - Readers: `reader` is read-only and redirected away from writer desk tools to `/escritorio/perfil`.
* **Never Query Heavy Content on Listings (Egress Bandwidth Guardrail):**  
  On the homepage (`page.tsx`), archive (`articulos/page.tsx`), news, author profiles, and dashboard lists, **never select full article content** (`content`). Select only the metadata needed for cards (`id, slug, title, subtitle, cover_image_url, type, created_at, users(full_name)`).
* **Decouple Auth from Public Reader SSR:**  
  Public article pages (`/articulo/[slug]`) must not call `getAuthenticatedUser()` / `cookies()` during initial server render. Doing so disables static caching/ISR and triggers dynamic SSR on every bot/crawler hit. Keep reader rendering cached (ISR `revalidate = 3600` or on-demand revalidation) and handle user-specific review actions on the client.
* **Storage Bucket Rules:**  
  * Use the primary public bucket: `media` (with `imagenes-articulos` recognized for legacy assets).
  * Standard canonical paths (via `@/lib/storage`):
    * Profile avatars: `profiles/{userId}/avatar-{timestamp}-{slug}.webp` (max 512x512)
    * Article covers: `publications/covers/{userId}/cover-{timestamp}-{slug}.webp` (max 1600x1200)
    * In-article images: `publications/inline/{userId}/{name}-{timestamp}-{slug}.webp` (max 1400x1400)
    * Legacy compatibility: `avatares/`, `portadas/`, and `contenido/` remain recognized for deletion/cleanup.
  * Client-side WebP compression and dimension limits must always be enforced via `uploadStorageImage()` before uploading to avoid exhausting bandwidth egress quotas.
  * Orphan prevention: Article covers and inline images must be purged via `cleanupPublicationImages()` when a publication is deleted.
Full review standards are in `CODING_STANDARDS.md`.

## Git Lifecycle & Verification Protocol

### Stage 1: Isolated Git Worktree
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:c266c95aa4454d50e42a02e5f54961a20b4c1e12cb8fc13731e9cbce0585b4ee -->

Never work directly on `development` or `main`. Fetch `origin/development` first and create a dedicated worktree under `.worktrees/` from `FETCH_HEAD`:
```bash
repo_root="$(git rev-parse --show-toplevel)" &&
git -C "$repo_root" fetch origin development &&
git -C "$repo_root" worktree add .worktrees/<branch-name> -b <branch-name> FETCH_HEAD &&
cd "$repo_root/.worktrees/<branch-name>" &&
ln -snf ../../.env.local .env.local &&
ln -snf ../../node_modules node_modules
```

<!-- /coderabbit-ai-generated:v1 -->

### Stage 2: Surgical Implementation & Local Verification
Keep edits focused and minimal. Before reporting work ready, run:
```bash
npm run check
npm run build
```
When touching `supabase/migrations/`, `supabase/seed.sql`, or DB constraints/triggers, also run:
```bash
npm run db:reset
npx supabase test db
npm run test:db
```
Update the canonical schema dump after migration changes:
```bash
npx supabase db dump --local -f database/full_schema.sql
```

### Stage 3: Review Gating & Commits
- During interactive single-branch development, **never run `git commit` without explicit user approval**; leave changes in the worktree for review and present a concise summary + verification results.
- Exception for orchestrated skill flows: during an explicit `/implement` or `/implement-spec` run, atomic Conventional Commits are permitted on isolated feature/integration worktree branches; **merging into `development` or `main` and pushing always requires explicit user approval**.

### Stage 4: Granular Micro-Commits
Stage files individually using Conventional Commits (`feat:`, `fix:`, `refactor:`, `style:`, `test:`, `docs:`, `chore:`). Never use blanket `git add .` or `git commit -am`.

### Stage 5: Merge to `development`, Cleanup & Release
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:e462f35cf30216d8e9388605fffdf1dc7f7438d47e3a8970cc4bb6f91bb94079 -->

After explicit user approval, return to the checkout root recorded in Stage 1. If using a new shell, set `repo_root` to that checkout root first.

```bash
cd "${repo_root:?Set repo_root to the checkout that hosts development}" &&
git checkout development &&
git merge <branch-name> --no-ff -m "merge: merge <branch-name> into development" &&
git push origin development &&
git worktree remove .worktrees/<branch-name> &&
git branch -d <branch-name>
```

<!-- /coderabbit-ai-generated:v1 -->
**Production release (`development` → `main`):** Verify `development` matches `origin/development`, run `npm run check` / `build` / `db:reset`, verify `database/full_schema.sql` is synced, then open the PR via `gh pr create --base main --head development` covering Summary, DB/Env impact, Verification results, and post-merge tag (`vX.Y.Z`) + production smoke checks. Pending `supabase/migrations/*.sql` files are applied automatically by Supabase's GitHub integration on merge to `main`.

## Local Supabase & Test Accounts

Check `package.json` for all dev/test/act/db scripts (`db:start`, `db:stop`, `db:reset`, `db:status`, `act:test`). Local endpoints: API `http://127.0.0.1:54321`, Studio `http://127.0.0.1:54323`, Inbucket `http://127.0.0.1:54324`, DB port `54322`.

- **Singleton stack:** All worktrees share one local Supabase instance (`54321`/`54322`). Reserve the stack for one worktree through the full `db:reset`, `supabase test db`, `test:db`, and `supabase db dump --local` sequence; standalone unit and component tests (`npm test`) may run in parallel.
- **Seed accounts:** Defined in `supabase/seed.sql` (local password `Password123!`, roles assigned via `public.user_roles`).
