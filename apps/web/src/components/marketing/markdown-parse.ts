/**
 * A small Markdown parser for operator-provided documents (Terms of Use, Privacy Policy). It produces a plain
 * tree that is rendered as React elements, so nothing is ever injected as HTML: raw HTML in the source shows up
 * as text, link targets are limited to http(s), mailto, same-site paths and #anchors, and images render as their
 * alt text (no third-party requests from a legal page).
 *
 * Supported: ATX and setext headings, paragraphs, hard line breaks, bullet and numbered lists (nested), block
 * quotes, fenced and indented code, thematic breaks, `code`, **strong**, *emphasis*, ~~strikethrough~~,
 * [links](https://…), <autolinks> and bare https:// URLs. Work is linear-ish in the input size: a delimiter
 * without a closer is remembered, so pathological input cannot make the parser quadratic.
 */

export type Inline =
  | { type: 'text'; value: string }
  | { type: 'code'; value: string }
  | { type: 'strong'; children: Inline[] }
  | { type: 'em'; children: Inline[] }
  | { type: 'del'; children: Inline[] }
  | { type: 'link'; href: string; children: Inline[] }
  | { type: 'br' };

export type Block =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; children: Inline[] }
  | { type: 'paragraph'; children: Inline[] }
  | { type: 'list'; ordered: boolean; start: number; tight: boolean; items: Block[][] }
  | { type: 'blockquote'; children: Block[] }
  | { type: 'code'; value: string }
  | { type: 'hr' };

/** Nesting deeper than this (lists in quotes in lists …) is rendered as plain paragraphs. */
const MAX_DEPTH = 12;

// ---- links ------------------------------------------------------------------------------------------------------

/**
 * The href to use for a link target, or null when it is not allowed. Whitespace and control characters are
 * removed first: browsers ignore them inside schemes (`java\nscript:`).
 */
export function safeHref(raw: string): string | null {
  // eslint-disable-next-line no-control-regex
  const href = raw.replace(/[\u0000- \u007f-\u009f]/g, '');
  if (!href) return null;
  if (/^https?:\/\/[^/\\]/i.test(href)) return href;
  if (/^mailto:[^\s@]+@[^\s@]+$/i.test(href)) return href;
  if (href.startsWith('#')) return href;
  if (href.startsWith('/') && !href.startsWith('//') && !href.startsWith('/\\')) return href;
  return null;
}

// ---- inline -----------------------------------------------------------------------------------------------------

const ESCAPABLE = /[\\`*_{}[\]()#+\-.!>~|<]/;
const isSpace = (ch: string | undefined) => ch === undefined || /\s/.test(ch);
const isWordChar = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);

class InlineParser {
  private readonly out: Inline[] = [];
  private text = '';
  /** Per delimiter kind: the smallest position from which a closer was searched for and not found. */
  private readonly noCloserFrom = new Map<string, number>();

  constructor(
    private readonly src: string,
    private readonly depth: number,
    private readonly inLink: boolean,
  ) {}

  parse(): Inline[] {
    const { src } = this;
    let i = 0;
    while (i < src.length) {
      const next = this.step(i);
      if (next !== null) {
        i = next;
        continue;
      }
      this.text += src[i];
      i++;
    }
    this.flush();
    return this.out;
  }

  private flush() {
    if (this.text) this.out.push({ type: 'text', value: this.text });
    this.text = '';
  }

  private push(node: Inline) {
    this.flush();
    this.out.push(node);
  }

  private nested(content: string, inLink = this.inLink): Inline[] {
    if (this.depth >= MAX_DEPTH) return [{ type: 'text', value: content }];
    return new InlineParser(content, this.depth + 1, inLink).parse();
  }

  /** Finds `needle` at or after `from`, remembering failures per `kind`. */
  private find(kind: string, needle: string, from: number, accept?: (at: number) => boolean): number {
    const failedFrom = this.noCloserFrom.get(kind);
    if (failedFrom !== undefined && from >= failedFrom) return -1;
    let at = this.src.indexOf(needle, from);
    while (at !== -1 && accept && !accept(at)) at = this.src.indexOf(needle, at + 1);
    if (at === -1) this.noCloserFrom.set(kind, Math.min(from, failedFrom ?? Infinity));
    return at;
  }

  /** Tries to parse a construct at `i`; returns the position after it, or null for a literal character. */
  private step(i: number): number | null {
    const { src } = this;
    const ch = src[i]!;
    switch (ch) {
      case '\\':
        if (src[i + 1] === '\n') {
          this.push({ type: 'br' });
          return i + 2;
        }
        if (src[i + 1] !== undefined && ESCAPABLE.test(src[i + 1]!)) {
          this.text += src[i + 1];
          return i + 2;
        }
        return null;
      case '\n': {
        // Two or more trailing spaces before a newline: hard break.
        if (/ {2,}$/.test(this.text)) {
          this.text = this.text.replace(/ +$/, '');
          this.push({ type: 'br' });
        } else {
          this.text = this.text.replace(/ +$/, '');
          this.text += ' ';
        }
        return i + 1;
      }
      case '`':
        return this.codeSpan(i);
      case '!':
        return src[i + 1] === '[' ? this.link(i + 1, true) : null;
      case '[':
        return this.link(i, false);
      case '<':
        return this.autolink(i);
      case '*':
      case '_':
        return this.emphasis(i, ch);
      case '~':
        return src[i + 1] === '~' ? this.strike(i) : null;
      case 'h':
      case 'H':
        return this.bareUrl(i);
      default:
        return null;
    }
  }

  private codeSpan(i: number): number | null {
    const { src } = this;
    let run = 0;
    while (src[i + run] === '`') run++;
    const fence = '`'.repeat(run);
    const close = this.find(`code${run}`, fence, i + run, (at) => src[at - 1] !== '`' && src[at + run] !== '`');
    if (close === -1) {
      this.text += fence;
      return i + run;
    }
    let value = src.slice(i + run, close).replace(/\n/g, ' ');
    if (value.length > 2 && value.startsWith(' ') && value.endsWith(' ') && value.trim()) {
      value = value.slice(1, -1);
    }
    this.push({ type: 'code', value });
    return close + run;
  }

  /** `[label](target)` / `![alt](src)` — `i` points at `[`. */
  private link(i: number, image: boolean): number | null {
    const { src } = this;
    // Matching `]` with balanced brackets, skipping escapes and code spans.
    let depth = 0;
    let end = -1;
    for (let j = i; j < src.length; j++) {
      const c = src[j];
      if (c === '\\') {
        j++;
        continue;
      }
      if (c === '[') depth++;
      else if (c === ']' && --depth === 0) {
        end = j;
        break;
      }
      if (j - i > 2000) break; // labels are short; do not scan whole documents per bracket
    }
    if (end === -1 || src[end + 1] !== '(') return null;
    // The destination may contain balanced parentheses (`(https://x.test/a_(b))`, `alert(1)`).
    let close = -1;
    let parens = 0;
    for (let j = end + 2; j < src.length && j - end < 2048; j++) {
      const c = src[j];
      if (c === '\\') {
        j++;
        continue;
      }
      if (c === '\n' && src[j + 1] === '\n') break;
      if (c === '(') parens++;
      else if (c === ')') {
        if (parens === 0) {
          close = j;
          break;
        }
        parens--;
      }
    }
    if (close === -1) return null;
    const label = src.slice(i + 1, end);
    // `(url "title")` — titles are dropped.
    const target = src
      .slice(end + 2, close)
      .trim()
      .replace(/\s+(["'(]).*$/, '')
      .replace(/^<(.*)>$/, '$1');
    if (image) {
      if (label) this.text += label;
      return close + 1;
    }
    const href = this.inLink ? null : safeHref(target);
    const children = this.nested(label, true);
    if (href) this.push({ type: 'link', href, children });
    else {
      this.flush();
      this.out.push(...children);
    }
    return close + 1;
  }

  private autolink(i: number): number | null {
    const { src } = this;
    const close = this.find('angle', '>', i + 1);
    if (close === -1 || close - i > 2048) return null;
    const inner = src.slice(i + 1, close);
    if (/\s/.test(inner)) return null;
    // CommonMark autolinks are absolute URIs (`<https://…>`) or email addresses; `</p>` and friends stay text.
    const isEmail = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(inner);
    if (!isEmail && !/^[a-z][a-z0-9+.-]{1,31}:/i.test(inner)) return null;
    const href = isEmail ? safeHref(`mailto:${inner}`) : safeHref(inner);
    if (!href || this.inLink) return null;
    this.push({ type: 'link', href, children: [{ type: 'text', value: inner.replace(/^mailto:/i, '') }] });
    return close + 1;
  }

  private bareUrl(i: number): number | null {
    if (this.inLink) return null;
    const { src } = this;
    if (isWordChar(src[i - 1])) return null;
    const match = /^https?:\/\/[^\s<>"'`]+/i.exec(src.slice(i, i + 2048));
    if (!match) return null;
    // Trailing punctuation belongs to the sentence, and an unbalanced `)` to surrounding parentheses.
    let url = match[0].replace(/[.,;:!?*_~]+$/, '');
    while (url.endsWith(')') && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) {
      url = url.slice(0, -1);
    }
    const href = safeHref(url);
    if (!href) return null;
    this.push({ type: 'link', href, children: [{ type: 'text', value: url }] });
    return i + url.length;
  }

  private emphasis(i: number, ch: '*' | '_'): number | null {
    const { src } = this;
    let run = 0;
    while (src[i + run] === ch) run++;
    const before = src[i - 1];
    const after = src[i + run];
    // An opener must be followed by non-space; `_` must not sit inside a word (snake_case stays literal).
    if (isSpace(after) || (ch === '_' && isWordChar(before))) {
      this.text += ch.repeat(run);
      return i + run;
    }
    const size = Math.min(run, 3);
    const fence = ch.repeat(size);
    const close = this.find(`${ch}${size}`, fence, i + run, (at) => {
      if (isSpace(src[at - 1])) return false;
      if (src[at + size] === ch) return false; // part of a longer run
      if (src[at - 1] === ch && size < 3) return false;
      return !(ch === '_' && isWordChar(src[at + size]));
    });
    if (close === -1) {
      this.text += ch.repeat(run);
      return i + run;
    }
    // Extra delimiter characters beyond the matched size are literal.
    if (run > size) this.text += ch.repeat(run - size);
    const inner = this.nested(src.slice(i + run, close));
    const node: Inline =
      size === 1
        ? { type: 'em', children: inner }
        : size === 2
          ? { type: 'strong', children: inner }
          : { type: 'strong', children: [{ type: 'em', children: inner }] };
    this.push(node);
    return close + size;
  }

  private strike(i: number): number | null {
    const { src } = this;
    if (isSpace(src[i + 2])) return null;
    const close = this.find('del', '~~', i + 2, (at) => !isSpace(src[at - 1]));
    if (close === -1) return null;
    this.push({ type: 'del', children: this.nested(src.slice(i + 2, close)) });
    return close + 2;
  }
}

export function parseInline(src: string, depth = 0): Inline[] {
  return new InlineParser(src, depth, false).parse();
}

// ---- blocks -----------------------------------------------------------------------------------------------------

const RE = {
  blank: /^\s*$/,
  fence: /^ {0,3}(`{3,}|~{3,})(.*)$/,
  hr: /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/,
  heading: /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/,
  setext1: /^ {0,3}=+[ \t]*$/,
  setext2: /^ {0,3}-+[ \t]*$/,
  quote: /^ {0,3}> ?(.*)$/,
  bullet: /^( {0,3})([-*+])([ \t]+)(.*)$/,
  ordered: /^( {0,3})(\d{1,9})([.)])([ \t]+)(.*)$/,
  emptyBullet: /^( {0,3})([-*+])[ \t]*$/,
  indented: /^(?: {4}|\t)(.*)$/,
};

interface ListMarker {
  ordered: boolean;
  /** `-`, `*`, `+`, `.` or `)`: a different marker starts a new list. */
  marker: string;
  start: number;
  /** Columns the item's content is indented by (continuation lines need at least this). */
  contentIndent: number;
  first: string;
}

function listMarker(line: string): ListMarker | null {
  const b = RE.bullet.exec(line);
  if (b) {
    const [, indent, marker, gap, rest] = b as unknown as [string, string, string, string, string];
    const gapWidth = gap.length > 4 ? 1 : gap.length;
    return {
      ordered: false,
      marker,
      start: 1,
      contentIndent: indent.length + 1 + gapWidth,
      first: gap.length > 4 ? `${gap.slice(1)}${rest}` : rest,
    };
  }
  const o = RE.ordered.exec(line);
  if (o) {
    const [, indent, num, delim, gap, rest] = o as unknown as [string, string, string, string, string, string];
    const gapWidth = gap.length > 4 ? 1 : gap.length;
    return {
      ordered: true,
      marker: delim,
      start: Number(num),
      contentIndent: indent.length + num.length + 1 + gapWidth,
      first: rest,
    };
  }
  const e = RE.emptyBullet.exec(line);
  if (e) {
    const [, indent, marker] = e as unknown as [string, string, string];
    return { ordered: false, marker, start: 1, contentIndent: indent.length + 2, first: '' };
  }
  return null;
}

const expandTabs = (line: string) => line.replace(/\t/g, '    ');

const leadingSpaces = (line: string) => line.length - line.trimStart().length;

/** A line that interrupts a paragraph (a new block starts). */
function startsBlock(line: string): boolean {
  if (RE.fence.test(line) || RE.hr.test(line) || RE.heading.test(line) || RE.quote.test(line)) return true;
  const marker = listMarker(line);
  // A numbered list only interrupts a paragraph when it starts at 1 (CommonMark), and never an empty item.
  return !!marker && !!marker.first.trim() && (!marker.ordered || marker.start === 1);
}

function parseBlockLines(lines: string[], depth: number): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (RE.blank.test(line)) {
      i++;
      continue;
    }

    const fence = RE.fence.exec(line);
    if (fence) {
      const marker = fence[1]!;
      const body: string[] = [];
      i++;
      while (i < lines.length) {
        const closing = new RegExp(`^ {0,3}${marker[0] === '`' ? '`' : '~'}{${marker.length},}[ \\t]*$`);
        if (closing.test(lines[i]!)) {
          i++;
          break;
        }
        body.push(lines[i]!);
        i++;
      }
      blocks.push({ type: 'code', value: body.join('\n') });
      continue;
    }

    if (RE.hr.test(line)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    const heading = RE.heading.exec(line);
    if (heading) {
      const level = heading[1]!.length as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({ type: 'heading', level, children: parseInline((heading[2] ?? '').trim(), depth) });
      i++;
      continue;
    }

    if (RE.indented.test(line)) {
      const body: string[] = [];
      while (i < lines.length && (RE.indented.test(lines[i]!) || RE.blank.test(lines[i]!))) {
        body.push(RE.indented.exec(lines[i]!)?.[1] ?? '');
        i++;
      }
      while (body.length && !body[body.length - 1]!.trim()) body.pop();
      blocks.push({ type: 'code', value: body.join('\n') });
      continue;
    }

    if (RE.quote.test(line)) {
      const inner: string[] = [];
      while (i < lines.length) {
        const q = RE.quote.exec(lines[i]!);
        if (q) inner.push(q[1]!);
        else if (!RE.blank.test(lines[i]!) && inner.length && !startsBlock(lines[i]!)) {
          inner.push(lines[i]!); // lazy continuation of the quoted paragraph
        } else break;
        i++;
      }
      blocks.push(
        depth >= MAX_DEPTH
          ? { type: 'paragraph', children: [{ type: 'text', value: inner.join(' ') }] }
          : { type: 'blockquote', children: parseBlockLines(inner, depth + 1) },
      );
      continue;
    }

    const marker = listMarker(line);
    if (marker) {
      const items: Block[][] = [];
      let tight = true;
      let current: ListMarker | null = marker;
      while (current) {
        const itemLines = [current.first];
        i++;
        let sawBlank = false;
        while (i < lines.length) {
          const next = lines[i]!;
          if (RE.blank.test(next)) {
            sawBlank = true;
            itemLines.push('');
            i++;
            continue;
          }
          if (leadingSpaces(next) >= current.contentIndent) {
            itemLines.push(next.slice(current.contentIndent));
            i++;
            if (sawBlank) tight = false;
            sawBlank = false;
            continue;
          }
          // Lazy continuation of the item's paragraph.
          if (!sawBlank && !startsBlock(next) && !listMarker(next)) {
            itemLines.push(next.trim());
            i++;
            continue;
          }
          break;
        }
        while (itemLines.length && !itemLines[itemLines.length - 1]!.trim()) itemLines.pop();
        items.push(
          depth >= MAX_DEPTH
            ? [{ type: 'paragraph', children: [{ type: 'text', value: itemLines.join(' ') }] }]
            : parseBlockLines(itemLines, depth + 1),
        );
        const following = i < lines.length ? listMarker(lines[i]!) : null;
        if (following && following.ordered === marker.ordered && following.marker === marker.marker) {
          if (sawBlank) tight = false;
          current = following;
        } else {
          current = null;
        }
      }
      blocks.push({ type: 'list', ordered: marker.ordered, start: marker.start, tight, items });
      continue;
    }

    // Paragraph (possibly a setext heading).
    // Leading indentation is dropped; trailing spaces stay (two of them make a hard line break).
    const para: string[] = [line.replace(/^\s+/, '')];
    i++;
    let setext: 1 | 2 | null = null;
    while (i < lines.length) {
      const next = lines[i]!;
      if (RE.setext1.test(next)) {
        setext = 1;
        i++;
        break;
      }
      if (RE.setext2.test(next)) {
        setext = 2;
        i++;
        break;
      }
      if (RE.blank.test(next) || startsBlock(next)) break;
      para.push(next.replace(/^\s+/, ''));
      i++;
    }
    const text = para.join('\n');
    blocks.push(
      setext
        ? { type: 'heading', level: setext, children: parseInline(text.replace(/\n/g, ' '), depth) }
        : { type: 'paragraph', children: parseInline(text.replace(/\s+$/, ''), depth) },
    );
  }
  return blocks;
}

/** Parses a Markdown document into blocks. */
export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n').map(expandTabs);
  return parseBlockLines(lines, 0);
}

/** Plain text of inline nodes (heading anchors, accessible names). */
export function inlineText(nodes: readonly Inline[]): string {
  return nodes
    .map((node) =>
      node.type === 'text' || node.type === 'code'
        ? node.value
        : node.type === 'br'
          ? ' '
          : inlineText(node.children),
    )
    .join('');
}

/** "1. Your account" → "1-your-account" (unique per document via `used`). */
export function slugify(text: string, used: Map<string, number>): string {
  const base =
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'section';
  const count = used.get(base) ?? 0;
  used.set(base, count + 1);
  return count === 0 ? base : `${base}-${count}`;
}
