'use client';

import { ChevronDown } from 'lucide-react';
import { Accordion } from 'radix-ui';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface FaqItem {
  /** Stable id (also the anchor: /help#tv-sign-in). */
  id: string;
  question: string;
  answer: ReactNode;
}

export interface FaqListProps {
  items: readonly FaqItem[];
  /** `single`: opening one closes the others (landing page); `multiple`: independent (help centre). */
  type?: 'single' | 'multiple';
  /** Heading level of the questions inside the page outline. */
  headingLevel?: 'h3' | 'h4';
  /** Item to open initially (e.g. from the URL hash). */
  defaultOpen?: string | null;
  className?: string;
}

const itemClass =
  'group rounded-xl border border-border bg-surface/70 backdrop-blur transition-colors data-[state=open]:border-border-strong data-[state=open]:bg-surface';

/** Questions and answers as an accordion: buttons with `aria-expanded`, arrow keys between questions (Radix). */
export function FaqList({ items, type = 'single', headingLevel = 'h3', defaultOpen, className }: FaqListProps) {
  const content = items.map((item) => (
    <Accordion.Item key={item.id} value={item.id} id={item.id} className={cn(itemClass, 'scroll-mt-24')}>
      <Accordion.Header asChild>
        {headingLevel === 'h3' ? <h3>{trigger(item)}</h3> : <h4>{trigger(item)}</h4>}
      </Accordion.Header>
      <Accordion.Content className="overflow-hidden data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in">
        <div className="grid gap-3 px-5 pb-5 text-base leading-7 text-muted sm:px-6 [&_a]:font-medium [&_a]:text-fg [&_a]:underline [&_a]:underline-offset-2 [&_strong]:font-semibold [&_strong]:text-fg">
          {item.answer}
        </div>
      </Accordion.Content>
    </Accordion.Item>
  ));
  const listClass = cn('grid gap-3', className);
  return type === 'multiple' ? (
    <Accordion.Root type="multiple" defaultValue={defaultOpen ? [defaultOpen] : undefined} className={listClass}>
      {content}
    </Accordion.Root>
  ) : (
    <Accordion.Root type="single" collapsible defaultValue={defaultOpen ?? undefined} className={listClass}>
      {content}
    </Accordion.Root>
  );
}

function trigger(item: FaqItem) {
  return (
    <Accordion.Trigger className="focus-ring flex w-full items-center justify-between gap-4 rounded-xl px-5 py-4 text-left font-display text-base font-semibold text-fg sm:px-6 sm:py-5 sm:text-lg">
      <span>{item.question}</span>
      <ChevronDown
        aria-hidden="true"
        className="size-5 shrink-0 text-muted transition-transform duration-200 group-data-[state=open]:rotate-180"
      />
    </Accordion.Trigger>
  );
}
