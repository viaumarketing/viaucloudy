/**
 * A small D-pad focus engine for the browser preview of the TV app (react-native-web has no TV focus engine):
 *
 * - Arrow keys move DOM focus to the nearest focusable element in that direction (tv/spatial.ts), within the
 *   current modal layer (`data-tv-layer`) when one is open.
 * - `TVFocusGuideView autoFocus` (rendered with `data-tv-autofocus`): entering the guide from outside focuses
 *   the child that had focus last (row memory), else the guide's first focusable child.
 * - `trapFocus*` (`data-tv-trap-*`): moving in that direction searches only inside the guide, so focus never
 *   leaves it that way (react-native-tvos runs the focus finder with the trapping view as root).
 * - A guide with `autoFocus` or `destinations` is a focus target across its whole frame, as on the devices.
 *
 * It is an approximation of the Android TV / tvOS engines for development and screenshots, not a substitute
 * for testing on a device.
 */
import { guideDestinations } from './guides.web';
import { directionForKey, findNextFocus, type Direction } from './spatial';

const FOCUSABLE = '[tabindex]:not([tabindex="-1"]), input, textarea, button, a[href]';
const memory = new WeakMap<Element, HTMLElement>();
let installed = false;

const trapAttribute: Record<Direction, string> = {
  up: 'tvTrapUp',
  down: 'tvTrapDown',
  left: 'tvTrapLeft',
  right: 'tvTrapRight',
};

function visible(element: HTMLElement): boolean {
  if (element.closest('[aria-hidden="true"]')) return false;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const style = window.getComputedStyle(element);
  return style.visibility !== 'hidden' && style.display !== 'none' && !element.hasAttribute('disabled');
}

/** The open modal layers (menus, dialogs): focus stays in the topmost one. */
function scope(): ParentNode {
  const layers = document.querySelectorAll<HTMLElement>('[data-tv-layer="true"]');
  return layers.length ? layers[layers.length - 1]! : document;
}

function focusables(root: ParentNode): HTMLElement[] {
  // react-native-web renders pressables as <button>: a tabindex of -1 (focusable={false}) takes them out.
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((element) => element.tabIndex >= 0 && visible(element));
}

function guidesOf(element: Element): HTMLElement[] {
  const guides: HTMLElement[] = [];
  let node = element.parentElement?.closest<HTMLElement>('[data-tv-guide="true"]') ?? null;
  while (node) {
    guides.push(node);
    node = node.parentElement?.closest<HTMLElement>('[data-tv-guide="true"]') ?? null;
  }
  return guides;
}

/** A guide the native engines treat as a focus target of its own (its whole frame): autoFocus or destinations. */
function isFocusTargetGuide(guide: HTMLElement): boolean {
  return guide.dataset.tvAutofocus === 'true' || (guideDestinations.get(guide)?.length ?? 0) > 0;
}

function usableDestination(guide: HTMLElement): HTMLElement | null {
  return (
    (guideDestinations.get(guide) ?? []).find(
      (node): node is HTMLElement => node instanceof HTMLElement && guide.contains(node) && visible(node) && node.tabIndex >= 0,
    ) ?? null
  );
}

/**
 * Where focus lands when it moves onto a guide's frame (react-native-tvos): its `destinations`, else (autoFocus)
 * the child focused last, else its first focusable child.
 */
function resolveGuide(guide: HTMLElement): HTMLElement | null {
  const destination = usableDestination(guide);
  if (destination) return destination;
  const remembered = memory.get(guide);
  if (remembered && guide.contains(remembered) && visible(remembered) && remembered.tabIndex >= 0) return remembered;
  return focusables(guide)[0] ?? null;
}

/**
 * What focus can move to from `current`, as react-native-tvos's `addFocusables` reports it: a guide with
 * autoFocus / destinations that focus is not in counts as one focusable (its frame) and hides its children;
 * everything else is itself.
 */
function candidatesFrom(root: ParentNode, current: Element, pool: HTMLElement[]): HTMLElement[] {
  const guides = Array.from(root.querySelectorAll<HTMLElement>('[data-tv-guide="true"]')).filter(
    (guide) => isFocusTargetGuide(guide) && !guide.contains(current) && visible(guide) && focusables(guide).length > 0,
  );
  const outermost = guides.filter((guide) => !guides.some((other) => other !== guide && other.contains(guide)));
  const elements = pool.filter(
    (element) => element !== current && !element.contains(current) && !outermost.some((guide) => guide.contains(element)),
  );
  return [...elements, ...outermost];
}

/** The element focused last (and where it was): focus that disappeared comes back near it. */
let last: { element: HTMLElement; rect: DOMRect } | null = null;

/** Focus was lost (the focused element was removed): the nearest focusable to where it was, else the first. */
function recover(all: HTMLElement[]): HTMLElement | undefined {
  if (last && last.element.isConnected && all.includes(last.element)) return last.element;
  if (!last) return all[0];
  const { rect } = last;
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  let best: { element: HTMLElement; distance: number } | null = null;
  for (const element of all) {
    const r = element.getBoundingClientRect();
    const distance = Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy);
    if (!best || distance < best.distance) best = { element, distance };
  }
  return best?.element ?? all[0];
}

function move(direction: Direction): boolean {
  const current = document.activeElement as HTMLElement | null;
  const root = scope();
  const all = focusables(root);
  if (!current || current === document.body || !root.contains(current)) {
    const target = recover(all);
    target?.focus();
    return Boolean(target);
  }
  const from = current.getBoundingClientRect();
  // A guide trapping this direction searches only among its own children (react-native-tvos runs the focus
  // finder with the trapping view as the root): focus moves inside it and never leaves it that way.
  const trap = guidesOf(current).find((guide) => guide.dataset[trapAttribute[direction]] === 'true');
  const pool = trap ? all.filter((element) => trap.contains(element)) : all;
  // Like the native engines, a guide with autoFocus / destinations is a focus target across its whole frame:
  // moving onto a row lands on its remembered card (or its first) even when another card of it is nearer.
  const candidates = candidatesFrom(trap ?? root, current, pool).map((element) => ({ id: element, rect: element.getBoundingClientRect() }));
  const found = findNextFocus(from, candidates, direction);
  if (!found) return false;
  const chosen = found;
  const next = found.dataset.tvGuide === 'true' ? resolveGuide(found) : found;
  if (!next) return false;
  debug({ direction, from: current.dataset.testid, chosen: chosen.dataset.testid, focused: next.dataset.testid });
  next.focus();
  return true;
}

/** `window.__tvFocusDebug = []` in the console records every move (development aid). */
function debug(entry: Record<string, unknown>) {
  const sink = (window as unknown as { __tvFocusDebug?: unknown[] }).__tvFocusDebug;
  if (Array.isArray(sink)) sink.push(entry);
}

/** Installs the engine once (browser preview only; tv/engine.ts is the native no-op). */
export function installFocusEngine(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  // The app draws its own focus rings.
  const style = document.createElement('style');
  style.textContent = '[tabindex]:focus, [tabindex]:focus-visible { outline: none; }';
  document.head.appendChild(style);

  document.addEventListener(
    'focusin',
    (event) => {
      const target = event.target as HTMLElement;
      for (const guide of guidesOf(target)) memory.set(guide, target);
      last = { element: target, rect: target.getBoundingClientRect() };
    },
    true,
  );

  // A remote's Select fires once per press: the browser would click the focused <button> again on every
  // auto-repeated Enter while the key is held (elements with a long press handle the hold themselves).
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Enter' && event.repeat) event.preventDefault();
    },
    true,
  );

  window.addEventListener('keydown', (event) => {
    const direction = directionForKey(event.key);
    if (!direction || event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return;
    const target = event.target as HTMLElement | null;
    // Text fields keep left/right for the caret.
    if (target && /^(INPUT|TEXTAREA)$/.test(target.tagName) && (direction === 'left' || direction === 'right')) return;
    // Never let arrows scroll the page: every screen scrolls itself to keep the focused element in place.
    event.preventDefault();
    move(direction);
  });
}

/** Moves DOM focus to an element (restoring focus after returning to a screen). */
export function focusElement(node: unknown): boolean {
  if (node && typeof (node as HTMLElement).focus === 'function') {
    (node as HTMLElement).focus();
    return true;
  }
  return false;
}
