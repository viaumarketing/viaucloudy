'use client';

import { useEffect } from 'react';
import { useBrandName } from '@/lib/brand';

/**
 * Document title for pages whose name is only known on the client (a title, a person, a search): "Name · Brand".
 * The static route metadata stays as the fallback until the data arrives.
 */
export function useDocumentTitle(title: string | null | undefined) {
  const brand = useBrandName();
  useEffect(() => {
    if (!title) return;
    const previous = document.title;
    const mine = `${title} · ${brand}`;
    document.title = mine;
    // A title modal closing over /browse gives the page its own title back (unless a navigation already set one).
    return () => {
      if (document.title === mine) document.title = previous;
    };
  }, [title, brand]);
}
