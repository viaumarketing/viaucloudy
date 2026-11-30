/**
 * Built-ins newer than the oldest supported TV engines (Tizen 5.5 = Chromium 69, webOS 5 = Chromium 68) that the
 * app, its packages or their dependencies call. Syntax is lowered by the build (see vite.config.ts); these fill
 * the runtime gaps, each only when missing. Imported first by main.tsx.
 */

/* eslint-disable no-extend-native */
type AnyFn = (...args: never[]) => unknown;

function define(target: object, name: string, value: AnyFn | object): void {
  if (name in target) return;
  Object.defineProperty(target, name, { value, configurable: true, writable: true, enumerable: false });
}

// globalThis — Chromium 71
if (typeof globalThis === 'undefined') {
  // eslint-disable-next-line no-restricted-globals
  (self as unknown as { globalThis: unknown }).globalThis = self;
}

// Object.fromEntries — Chromium 73
define(Object, 'fromEntries', function fromEntries(entries: Iterable<readonly [PropertyKey, unknown]>) {
  const result: Record<PropertyKey, unknown> = {};
  for (const [key, value] of entries) result[key] = value;
  return result;
});

// Object.hasOwn — Chromium 93
define(Object, 'hasOwn', function hasOwn(object: object, key: PropertyKey) {
  return Object.prototype.hasOwnProperty.call(object, key);
});

// Array.prototype.flat / flatMap — Chromium 69
define(Array.prototype, 'flat', function flat(this: unknown[], depth = 1): unknown[] {
  const out: unknown[] = [];
  const walk = (items: unknown[], level: number) => {
    for (const item of items) {
      if (Array.isArray(item) && level > 0) walk(item, level - 1);
      else out.push(item);
    }
  };
  walk(this, Math.floor(depth));
  return out;
});
define(Array.prototype, 'flatMap', function flatMap(
  this: unknown[],
  callback: (value: unknown, index: number, array: unknown[]) => unknown,
  thisArg?: unknown,
): unknown[] {
  const out: unknown[] = [];
  this.forEach((value, index, array) => {
    const mapped = callback.call(thisArg, value, index, array);
    if (Array.isArray(mapped)) out.push(...mapped);
    else out.push(mapped);
  });
  return out;
});

// Array.prototype.at / String.prototype.at — Chromium 92
function at(this: { length: number; [index: number]: unknown }, index: number): unknown {
  const n = Math.trunc(index) || 0;
  const i = n < 0 ? this.length + n : n;
  return i < 0 || i >= this.length ? undefined : this[i];
}
define(Array.prototype, 'at', at);
define(String.prototype, 'at', function stringAt(this: string, index: number) {
  return at.call(this, index);
});

// Array.prototype.findLast / findLastIndex — Chromium 97
define(Array.prototype, 'findLastIndex', function findLastIndex(
  this: unknown[],
  predicate: (value: unknown, index: number, array: unknown[]) => unknown,
): number {
  for (let i = this.length - 1; i >= 0; i--) if (predicate(this[i], i, this)) return i;
  return -1;
});
define(Array.prototype, 'findLast', function findLast(
  this: unknown[],
  predicate: (value: unknown, index: number, array: unknown[]) => unknown,
): unknown {
  for (let i = this.length - 1; i >= 0; i--) if (predicate(this[i], i, this)) return this[i];
  return undefined;
});

// String.prototype.replaceAll — Chromium 85 (string patterns; regular expressions must be global, as specified)
define(String.prototype, 'replaceAll', function replaceAll(
  this: string,
  pattern: string | RegExp,
  replacement: string | ((substring: string, ...args: unknown[]) => string),
): string {
  if (pattern instanceof RegExp) {
    if (!pattern.global) throw new TypeError('replaceAll must be called with a global RegExp');
    return this.replace(pattern, replacement as string);
  }
  const escaped = String(pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return this.replace(new RegExp(escaped, 'g'), replacement as string);
});

// Promise.allSettled — Chromium 76
define(Promise, 'allSettled', function allSettled(promises: Iterable<unknown>) {
  return Promise.all(
    Array.from(promises, (p) =>
      Promise.resolve(p).then(
        (value) => ({ status: 'fulfilled', value }),
        (reason: unknown) => ({ status: 'rejected', reason }),
      ),
    ),
  );
});

// queueMicrotask — Chromium 71
if (typeof queueMicrotask !== 'function') {
  (globalThis as { queueMicrotask?: (cb: () => void) => void }).queueMicrotask = (callback) => {
    void Promise.resolve().then(callback);
  };
}

export {};
