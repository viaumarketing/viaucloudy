/**
 * The operator's Terms of Use / Privacy Policy are Markdown (GET /system/legal, "Markdown without raw HTML").
 * The app shows them as plain text blocks — headings, paragraphs and lists — without links or HTML. Pure: unit
 * tested.
 */

export type MarkdownBlock =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; ordered: boolean; items: string[] };

const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const BULLET = /^\s*([-*+])\s+(.*)$/;
const NUMBERED = /^\s*(\d{1,9})[.)]\s+(.*)$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;

/** Splits Markdown into blocks; inline markup is flattened with `inlineText`. */
export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;

  const flushParagraph = () => {
    const text = inlineText(paragraph.join(' '));
    if (text) blocks.push({ type: 'paragraph', text });
    paragraph = [];
  };
  const flushList = () => {
    if (list) {
      const items = list.items.map(inlineText).filter(Boolean);
      if (items.length) blocks.push({ type: 'list', ordered: list.ordered, items });
    }
    list = null;
  };

  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      const text = inlineText(heading[2] ?? '');
      if (text) blocks.push({ type: 'heading', level: heading[1]!.length, text });
      continue;
    }
    if (RULE.test(line)) {
      flushParagraph();
      flushList();
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    const item = bullet?.[2] ?? numbered?.[2];
    if (item !== undefined) {
      flushParagraph();
      const ordered = !!numbered;
      if (!list || list.ordered !== ordered) {
        flushList();
        list = { ordered, items: [] };
      }
      list.items.push(item);
      continue;
    }
    const current = list as { ordered: boolean; items: string[] } | null;
    if (current && /^\s+/.test(line) && current.items.length) {
      // An indented line continues the last list item.
      current.items[current.items.length - 1] += ` ${line.trim()}`;
      continue;
    }
    flushList();
    paragraph.push(line.trim());
  }
  flushParagraph();
  flushList();
  return blocks;
}

/**
 * Inline Markdown → plain text: `[label](url)` keeps the label and shows the address, images keep their alt text,
 * emphasis / code marks and any HTML tags are dropped, backslash escapes are resolved.
 */
export function inlineText(text: string): string {
  return text
    .replace(/<[^>\n]*>/g, (tag) => (/^<https?:\/\/[^>\s]+>$/i.test(tag) ? tag.slice(1, -1) : ''))
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g, (_m, label: string, url: string) =>
      label.trim() === url.trim() ? url : `${label} (${url})`,
    )
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(^|[\s(])([*_])(?=\S)([\s\S]*?\S)\2(?=$|[\s).,;:!?])/g, '$1$3')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}
