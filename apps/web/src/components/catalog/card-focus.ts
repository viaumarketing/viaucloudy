/**
 * Where the focus goes when a card is removed from its row or grid (Continue Watching "remove"): the card that
 * takes its place, else the one before it, else the first card of the next row — not the page itself.
 */
export function neighbourCardLink(from: Element | null): HTMLElement | null {
  const item = from?.closest('li');
  for (const sibling of [item?.nextElementSibling, item?.previousElementSibling]) {
    const link = sibling?.querySelector<HTMLElement>('a[data-card-link]');
    if (link) return link;
  }
  return (
    item?.closest('section')?.nextElementSibling?.querySelector<HTMLElement>('a[data-card-link]') ?? null
  );
}
