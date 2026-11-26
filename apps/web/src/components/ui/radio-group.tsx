'use client';

import { RadioGroup as RadixRadioGroup } from 'radix-ui';
import { useId, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export interface RadioOption<T extends string = string> {
  value: T;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}

export interface RadioGroupProps<T extends string = string> {
  options: ReadonlyArray<RadioOption<T>>;
  value?: T;
  defaultValue?: T;
  onValueChange?: (value: T) => void;
  name?: string;
  /** Accessible group name when there is no visible legend wired with `aria-labelledby`. */
  'aria-label'?: string;
  'aria-labelledby'?: string;
  orientation?: 'vertical' | 'horizontal';
  /** `cards` renders each option as a selectable tile. */
  variant?: 'default' | 'cards';
  disabled?: boolean;
  className?: string;
}

/** Radix radio group: arrow keys move between options, one tab stop. */
export function RadioGroup<T extends string = string>({
  options,
  onValueChange,
  orientation = 'vertical',
  variant = 'default',
  className,
  ...props
}: RadioGroupProps<T>) {
  const baseId = useId();
  return (
    <RadixRadioGroup.Root
      orientation={orientation}
      onValueChange={(v) => onValueChange?.(v as T)}
      className={cn(
        'grid gap-2',
        orientation === 'horizontal' && 'grid-flow-col auto-cols-fr',
        className,
      )}
      {...props}
    >
      {options.map((option) => {
        const id = `${baseId}-${option.value}`;
        return (
          <label
            key={option.value}
            htmlFor={id}
            className={cn(
              'group flex cursor-pointer items-start gap-3 text-sm',
              variant === 'cards' &&
                'rounded-lg border border-border-strong bg-white/[0.03] p-3 transition-colors hover:border-white/30 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/10',
              option.disabled && 'cursor-not-allowed opacity-50',
            )}
          >
            <RadixRadioGroup.Item
              id={id}
              value={option.value}
              disabled={option.disabled}
              className="focus-ring mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border border-border-strong transition-colors data-[state=checked]:border-primary"
            >
              <RadixRadioGroup.Indicator className="block size-2.5 rounded-full bg-primary" />
            </RadixRadioGroup.Item>
            <span className="grid gap-0.5">
              <span className="font-medium text-fg">{option.label}</span>
              {option.description && <span className="text-xs text-muted">{option.description}</span>}
            </span>
          </label>
        );
      })}
    </RadixRadioGroup.Root>
  );
}
