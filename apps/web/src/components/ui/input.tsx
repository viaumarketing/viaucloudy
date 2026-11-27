'use client';

import type { InputHTMLAttributes, ReactNode, Ref, TextareaHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';
import { controlClassName, useFieldControl } from './form-field';

const SIZES = { sm: 'h-9', md: 'h-11', lg: 'h-12 text-base' } as const;

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: keyof typeof SIZES;
  /** Marks the control invalid (also set automatically by a <FormField error>). */
  invalid?: boolean;
  /** Icon or text inside the left edge. */
  startAdornment?: ReactNode;
  /** Element inside the right edge (e.g. a reveal button). */
  endAdornment?: ReactNode;
  ref?: Ref<HTMLInputElement>;
}

export function Input({
  size = 'md',
  invalid,
  startAdornment,
  endAdornment,
  className,
  required,
  ...props
}: InputProps) {
  const { invalid: isInvalid, ...aria } = useFieldControl({ ...props, invalid, required });
  const input = (
    <input
      {...props}
      {...aria}
      required={required}
      className={cn(
        controlClassName(isInvalid),
        SIZES[size],
        startAdornment && 'pl-10',
        endAdornment && 'pr-11',
        !startAdornment && !endAdornment && className,
      )}
    />
  );
  if (!startAdornment && !endAdornment) return input;
  return (
    <div className={cn('relative flex items-center', className)}>
      {startAdornment && (
        <span className="pointer-events-none absolute left-3 flex text-subtle [&_svg]:size-4">
          {startAdornment}
        </span>
      )}
      {input}
      {endAdornment && <span className="absolute right-1.5 flex">{endAdornment}</span>}
    </div>
  );
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
  ref?: Ref<HTMLTextAreaElement>;
}

export function Textarea({ invalid, className, rows = 4, required, ...props }: TextareaProps) {
  const { invalid: isInvalid, ...aria } = useFieldControl({ ...props, invalid, required });
  return (
    <textarea
      rows={rows}
      {...props}
      {...aria}
      required={required}
      className={cn(controlClassName(isInvalid), 'min-h-20 resize-y py-2.5', className)}
    />
  );
}
