'use client';

import { useTitle } from '@viaucloudy/app-core';
import { X } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui';
import { routes } from '@/lib/routes';
import { CircleButton } from './actions';
import { TitleView } from './title-view';

/**
 * Title details as a modal over the page the user came from (an intercepted /title/{id} navigation): closing
 * goes back, and the URL stays shareable — opening it directly or refreshing shows the full title page.
 *
 * A title link followed from outside the browse pages (the player, the profile picker) is intercepted too, but
 * then Next.js has no browse page to keep beneath the modal and the page area stays empty: the details are drawn
 * there as the full title page instead of a modal over nothing.
 */
export function TitleModal({ id, initialSeason = null }: { id: string; initialSeason?: number | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const title = useTitle(id);
  // undefined: not measured yet (the new layout is committed, but not painted, when the layout effect runs).
  const [pageHost, setPageHost] = useState<HTMLElement | null | undefined>(undefined);

  useLayoutEffect(() => {
    const main = document.getElementById('main');
    const asPage = main !== null && main.childElementCount === 0;
    setPageHost(asPage ? main : null);
    // A new page starts at the top (e.g. "More like this" from the bottom of the previous one).
    if (asPage) window.scrollTo(0, 0);
  }, []);

  // A parallel slot keeps its last page after navigating elsewhere (a person, the player …): close then.
  if (pathname !== routes.title(id) || pageHost === undefined) return null;
  if (pageHost) return createPortal(<TitleView id={id} initialSeason={initialSeason} />, pageHost);
  const close = () => router.back();

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        size="2xl"
        hideClose
        aria-describedby={undefined}
        className="max-w-5xl overflow-x-hidden border-white/10 bg-bg p-0"
      >
        <DialogTitle className="sr-only">{title.data?.title ?? 'Title details'}</DialogTitle>
        <div className="sticky top-0 z-40 flex h-0 justify-end">
          <CircleButton label="Close" onClick={close} className="mt-3 mr-3 bg-black/60" tooltip={false}>
            <X aria-hidden="true" />
          </CircleButton>
        </div>
        <TitleView id={id} initialSeason={initialSeason} modal />
      </DialogContent>
    </Dialog>
  );
}
