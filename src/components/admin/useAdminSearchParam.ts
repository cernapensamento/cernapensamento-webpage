'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ADMIN_QUERY_KEYS, buildAdminQueryString } from '@/lib/admin/searchParams';

export const ADMIN_SEARCH_DEBOUNCE_MS = 300;

export interface UseAdminSearchParamOptions {
  paramKey?: string;
  debounceMs?: number;
}

/**
 * Syncs a search input with the URL query string using ~300ms debounce (plus immediate Enter submit),
 * always resetting `page` to 1 (omitting `page=1`) and clearing `cursor`.
 */
export function useAdminSearchParam(options: UseAdminSearchParamOptions = {}) {
  const { paramKey = ADMIN_QUERY_KEYS.Q, debounceMs = ADMIN_SEARCH_DEBOUNCE_MS } = options;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const urlValue = searchParams.get(paramKey) ?? '';

  const [value, setValue] = useState(urlValue);
  const [prevUrlValue, setPrevUrlValue] = useState(urlValue);
  if (prevUrlValue !== urlValue) {
    setPrevUrlValue(urlValue);
    setValue(urlValue);
  }
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchParamsRef = useRef(searchParams);
  useEffect(() => {
    searchParamsRef.current = searchParams;
  }, [searchParams]);

  const commitValue = useCallback(
    (nextValue: string) => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      const trimmed = nextValue.trim();
      const query = buildAdminQueryString(
        searchParamsRef.current,
        { [paramKey]: trimmed || null },
        { resetPagination: true }
      );
      const nextHref = query ? `${pathname}?${query}` : pathname;
      router.replace(nextHref, { scroll: false });
    },
    [paramKey, pathname, router]
  );

  const onChange = useCallback(
    (nextValue: string) => {
      setValue(nextValue);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        commitValue(nextValue);
      }, debounceMs);
    },
    [commitValue, debounceMs]
  );

  const onSubmitNow = useCallback(
    (overrideValue?: string) => {
      commitValue(overrideValue ?? value);
    },
    [commitValue, value]
  );

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  return {
    value,
    onChange,
    onSubmitNow,
  };
}
