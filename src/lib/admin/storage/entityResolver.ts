import type { SupabaseClient } from '@supabase/supabase-js';
import { DB_TABLES, PUBLICATION_COLS, USER_COLS } from '@/lib/db/schema';
import { i18n, type Locale } from '@/i18n-config';
import { resolveLocalizedText } from '@/lib/i18n/resolveLocalizedText';
import type {
  ResolvedStorageEntity,
  StorageObjectItem,
  StorageObjectWithEntity,
} from './types';

interface UserSummaryRow {
  id: string;
  full_name: string | null;
  slug: string | null;
}

interface PublicationSummaryRow {
  id: string;
  title: Record<string, string> | null;
  slug: string | null;
  original_language: string | null;
}

/**
 * Batch-resolves `{userId}` and `{publicationId}` UUIDs for the current page ONLY
 * against `public.users` (`id, full_name, slug`) and `public.publications`
 * (`id, title, slug, original_language`) — never selecting `publications.content`.
 * Any unresolved UUID is flagged as `{ status: 'missing' }`.
 */
export async function resolveStorageEntities(
  client: SupabaseClient,
  items: readonly StorageObjectItem[],
  lang: Locale
): Promise<StorageObjectWithEntity[]> {
  const userIds = new Set<string>();
  const publicationIds = new Set<string>();

  for (const item of items) {
    if (!item.entityRef) continue;
    if (item.entityRef.kind === 'user') {
      userIds.add(item.entityRef.id);
    } else {
      publicationIds.add(item.entityRef.id);
    }
  }

  const usersMap = new Map<string, UserSummaryRow>();
  const publicationsMap = new Map<string, PublicationSummaryRow>();
  let usersQueryFailed = false;
  let publicationsQueryFailed = false;

  const queries: Promise<void>[] = [];

  if (userIds.size > 0) {
    const ids = Array.from(userIds);
    queries.push(
      Promise.resolve(
        client
          .from(DB_TABLES.USERS)
          .select(`${USER_COLS.ID}, ${USER_COLS.FULL_NAME}, ${USER_COLS.SLUG}`)
          .in(USER_COLS.ID, ids)
      ).then(({ data, error }) => {
        if (error) {
          usersQueryFailed = true;
          console.warn('[Storage:entityResolver] Failed to resolve users:', error.message);
          return;
        }
        if (!Array.isArray(data)) return;
        for (const row of data as unknown as UserSummaryRow[]) {
          if (row?.id) usersMap.set(row.id.toLowerCase(), row);
        }
      })
    );
  }

  if (publicationIds.size > 0) {
    const ids = Array.from(publicationIds);
    queries.push(
      Promise.resolve(
        client
          .from(DB_TABLES.PUBLICATIONS)
          .select(
            `${PUBLICATION_COLS.ID}, ${PUBLICATION_COLS.TITLE}, ${PUBLICATION_COLS.SLUG}, ${PUBLICATION_COLS.ORIGINAL_LANGUAGE}`
          )
          .in(PUBLICATION_COLS.ID, ids)
      ).then(({ data, error }) => {
        if (error) {
          publicationsQueryFailed = true;
          console.warn('[Storage:entityResolver] Failed to resolve publications:', error.message);
          return;
        }
        if (!Array.isArray(data)) return;
        for (const row of data as unknown as PublicationSummaryRow[]) {
          if (row?.id) publicationsMap.set(row.id.toLowerCase(), row);
        }
      })
    );
  }

  if (queries.length > 0) {
    await Promise.all(queries);
  }

  return items.map((item) => {
    if (!item.entityRef) {
      return { ...item, resolvedEntity: null };
    }

    if (item.entityRef.kind === 'user') {
      if (usersQueryFailed) {
        return {
          ...item,
          resolvedEntity: {
            kind: 'user',
            id: item.entityRef.id,
            status: 'unknown',
          },
        };
      }
      const user = usersMap.get(item.entityRef.id);
      const resolvedEntity: ResolvedStorageEntity = user
        ? {
            kind: 'user',
            id: item.entityRef.id,
            status: 'found',
            label: user.full_name?.trim() || user.slug || item.entityRef.id,
            slug: user.slug ?? undefined,
          }
        : {
            kind: 'user',
            id: item.entityRef.id,
            status: 'missing',
          };
      return { ...item, resolvedEntity };
    }

    if (publicationsQueryFailed) {
      return {
        ...item,
        resolvedEntity: {
          kind: 'publication',
          id: item.entityRef.id,
          status: 'unknown',
        },
      };
    }

    const publication = publicationsMap.get(item.entityRef.id);
    const resolvedEntity: ResolvedStorageEntity = publication
      ? {
          kind: 'publication',
          id: item.entityRef.id,
          status: 'found',
          label:
            resolveLocalizedText(
              publication.title,
              lang,
              publication.original_language || i18n.defaultLocale
            ) ||
            publication.slug ||
            item.entityRef.id,
          slug: publication.slug ?? undefined,
        }
      : {
          kind: 'publication',
          id: item.entityRef.id,
          status: 'missing',
        };
    return { ...item, resolvedEntity };
  });
}
