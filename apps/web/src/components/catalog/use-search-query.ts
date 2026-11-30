'use client';

import { useSearch } from '@viaucloudy/app-core';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

/** `/search` or `/search?q=…` for a (trimmed) query. */
export function searchHref(pathname: string, query: string): string {
  const q = query.trim();
  return q ? `${pathname}?q=${encodeURIComponent(q)}` : pathname;
}

/**
 * Instant search state synced with `?q=`: the field updates at every keystroke, results follow the debounced
 * query, and the URL follows the results (replace, so typing does not fill the history). Opening a link with
 * `?q=` — or going back to one — fills the field.
 */
export function useSearchQuery({ debounceMs = 250 }: { debounceMs?: number } = {}) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const urlQuery = params.get('q') ?? '';
  const [input, setInput] = useState(urlQuery);
  // The query the URL holds because of us; any other change of `?q=` comes from navigation.
  const synced = useRef(urlQuery.trim());

  useEffect(() => {
    if (urlQuery.trim() === synced.current) return;
    synced.current = urlQuery.trim();
    setInput(urlQuery);
  }, [urlQuery]);

  const search = useSearch(input, { debounceMs, limit: 48 });
  const { debouncedQuery } = search;

  useEffect(() => {
    if (debouncedQuery === synced.current) return;
    synced.current = debouncedQuery;
    router.replace(searchHref(pathname, debouncedQuery), { scroll: false });
  }, [debouncedQuery, pathname, router]);

  return { input, setInput, search };
}
