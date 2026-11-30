import { useCallback, useRef, type CSSProperties, type FocusEvent, type ReactNode } from 'react';

/**
 * Where to scroll so that the focused element `[top, bottom]` (relative to the content) is visible inside a viewport
 * of `height`, with `margin` above / below it. Returns the current `scrollTop` when nothing needs to move. Pure.
 */
export function followScrollTop(
  scrollTop: number,
  height: number,
  top: number,
  bottom: number,
  margin: { top: number; bottom: number },
  contentHeight = Number.POSITIVE_INFINITY,
): number {
  const maxScroll = Math.max(0, contentHeight - height);
  let next = scrollTop;
  if (top - margin.top < scrollTop) next = top - margin.top;
  else if (bottom + margin.bottom > scrollTop + height) next = bottom + margin.bottom - height;
  return Math.max(0, Math.min(maxScroll, Math.round(next)));
}

/**
 * A vertically scrolling region driven by focus: whenever an element inside gets focus (the spatial navigation
 * focuses the DOM node, without the browser's own scrolling), the region scrolls just enough to show it, smoothly.
 * Native scrolling of an `overflow: hidden` box, which TV engines composite cheaply.
 */
export function ScrollArea({
  className,
  style,
  marginTop = 120,
  marginBottom = 120,
  /** Elements whose top is above this (content px) scroll the region back to the very top. */
  snapTopWithin = 0,
  children,
  testId,
}: {
  className?: string;
  style?: CSSProperties;
  marginTop?: number;
  marginBottom?: number;
  snapTopWithin?: number;
  children: ReactNode;
  testId?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onFocus = useCallback(
    (event: FocusEvent<HTMLDivElement>) => {
      const box = ref.current;
      const target = event.target as HTMLElement;
      if (!box || target === box) return;
      const boxRect = box.getBoundingClientRect();
      // The stage is scaled to the screen: convert screen px back to layout px.
      const scale = box.offsetHeight > 0 ? boxRect.height / box.offsetHeight : 1;
      const rect = target.getBoundingClientRect();
      const top = (rect.top - boxRect.top) / scale + box.scrollTop;
      const bottom = (rect.bottom - boxRect.top) / scale + box.scrollTop;
      const next =
        top <= snapTopWithin
          ? 0
          : followScrollTop(
              box.scrollTop,
              box.clientHeight,
              top,
              bottom,
              { top: marginTop, bottom: marginBottom },
              box.scrollHeight,
            );
      if (next !== box.scrollTop) {
        try {
          box.scrollTo({ top: next, behavior: 'smooth' });
        } catch {
          box.scrollTop = next;
        }
      }
    },
    [marginTop, marginBottom, snapTopWithin],
  );
  return (
    <div ref={ref} className={`scroll-area ${className ?? ''}`} style={style} onFocus={onFocus} data-testid={testId}>
      {children}
    </div>
  );
}
