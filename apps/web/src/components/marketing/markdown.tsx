import { Fragment, useMemo, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { inlineText, parseMarkdown, slugify, type Block, type Inline } from './markdown-parse';

/**
 * Renders operator-written Markdown (legal documents) as React elements: no HTML is ever injected, raw HTML in
 * the source shows as text, and only safe link targets become links (see markdown-parse.ts).
 */
export interface MarkdownProps {
  source: string;
  /** Heading levels are shifted by this much (`#` → h2 under a page's h1 by default). */
  headingOffset?: number;
  /**
   * The page's own title: a leading top-level heading that only repeats it ("# Terms of use" under the page's
   * "Terms of use") is left out instead of showing the title twice.
   */
  pageTitle?: string;
  className?: string;
}

/**
 * Element ids the app shell already uses: a document heading that slugifies to one of them gets a suffix instead
 * of a duplicate id (a "Main" heading must not steal the skip link's `#main` target).
 */
export const RESERVED_IDS: readonly string[] = ['main', 'legal-title'];

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Drops a first `#` heading that repeats `pageTitle`. */
export function withoutRepeatedTitle(blocks: readonly Block[], pageTitle: string | undefined): readonly Block[] {
  const [first, ...rest] = blocks;
  if (pageTitle && first?.type === 'heading' && first.level === 1 && sameText(inlineText(first.children), pageTitle)) {
    return rest;
  }
  return blocks;
}

export function Markdown({ source, headingOffset = 1, pageTitle, className }: MarkdownProps) {
  const blocks = useMemo(() => withoutRepeatedTitle(parseMarkdown(source), pageTitle), [source, pageTitle]);
  const slugs = new Map<string, number>(RESERVED_IDS.map((id) => [id, 1]));
  return (
    <div className={cn('markdown grid gap-4 text-base leading-7 text-muted', className)}>
      {renderBlocks(blocks, { headingOffset, slugs })}
    </div>
  );
}

interface RenderContext {
  headingOffset: number;
  slugs: Map<string, number>;
}

const HEADING_CLASSES: Record<number, string> = {
  2: 'mt-6 font-display text-2xl font-bold tracking-tight text-fg',
  3: 'mt-4 font-display text-xl font-bold text-fg',
  4: 'mt-2 text-lg font-semibold text-fg',
  5: 'text-base font-semibold text-fg',
  6: 'text-sm font-semibold tracking-wide text-fg uppercase',
};

function renderBlocks(blocks: readonly Block[], ctx: RenderContext): ReactNode {
  return blocks.map((block, index) => <Fragment key={index}>{renderBlock(block, ctx)}</Fragment>);
}

function renderBlock(block: Block, ctx: RenderContext): ReactNode {
  switch (block.type) {
    case 'heading': {
      const level = Math.min(6, Math.max(2, block.level + ctx.headingOffset));
      const Tag = `h${level}` as 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
      const id = slugify(inlineText(block.children), ctx.slugs);
      return (
        <Tag id={id} className={cn('scroll-mt-24 first:mt-0', HEADING_CLASSES[level])}>
          {renderInlines(block.children)}
        </Tag>
      );
    }
    case 'paragraph':
      return <p>{renderInlines(block.children)}</p>;
    case 'list': {
      const items = block.items.map((item, index) => (
        <li key={index} className="pl-1">
          {block.tight ? renderTight(item, ctx) : <div className="grid gap-3">{renderBlocks(item, ctx)}</div>}
        </li>
      ));
      return block.ordered ? (
        <ol
          start={block.start === 1 ? undefined : block.start}
          className="grid list-decimal gap-1.5 pl-6 marker:text-subtle"
        >
          {items}
        </ol>
      ) : (
        <ul className="grid list-disc gap-1.5 pl-6 marker:text-subtle">{items}</ul>
      );
    }
    case 'blockquote':
      return (
        <blockquote className="grid gap-3 border-l-2 border-primary/50 pl-4 text-muted italic">
          {renderBlocks(block.children, ctx)}
        </blockquote>
      );
    case 'code':
      return (
        <pre className="overflow-x-auto rounded-lg border border-border bg-bg-alt p-4 text-sm leading-6">
          <code className="font-mono text-fg">{block.value}</code>
        </pre>
      );
    case 'hr':
      return <hr className="my-2 border-border" />;
  }
}

/** Tight list items render their paragraphs without <p> wrappers. */
function renderTight(blocks: readonly Block[], ctx: RenderContext): ReactNode {
  return blocks.map((block, index) =>
    block.type === 'paragraph' ? (
      <Fragment key={index}>{renderInlines(block.children)}</Fragment>
    ) : (
      <div key={index} className="mt-1.5">
        {renderBlock(block, ctx)}
      </div>
    ),
  );
}

function renderInlines(nodes: readonly Inline[]): ReactNode {
  return nodes.map((node, index) => <Fragment key={index}>{renderInline(node)}</Fragment>);
}

function renderInline(node: Inline): ReactNode {
  switch (node.type) {
    case 'text':
      return node.value;
    case 'br':
      return <br />;
    case 'code':
      return (
        <code className="rounded bg-white/8 px-1.5 py-0.5 font-mono text-[0.875em] text-fg">{node.value}</code>
      );
    case 'strong':
      return <strong className="font-semibold text-fg">{renderInlines(node.children)}</strong>;
    case 'em':
      return <em>{renderInlines(node.children)}</em>;
    case 'del':
      return <del>{renderInlines(node.children)}</del>;
    case 'link': {
      const external = /^https?:/i.test(node.href);
      return (
        <a
          href={node.href}
          className="focus-ring rounded-sm font-medium text-primary-hover underline decoration-primary/40 underline-offset-2 hover:decoration-primary-hover"
          {...(external ? { target: '_blank', rel: 'noopener noreferrer nofollow' } : {})}
        >
          {renderInlines(node.children)}
          {external && <span className="sr-only"> (opens in a new tab)</span>}
        </a>
      );
    }
  }
}
