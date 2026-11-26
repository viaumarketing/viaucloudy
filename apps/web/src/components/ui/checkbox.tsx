'use client';

import { Check, Minus } from 'lucide-react';
import { Checkbox as RadixCheckbox } from 'radix-ui';
import { useId, type ReactNode, type Ref } from 'react';
import { cn } from '@/lib/cn';
import { useFieldControl } from './form-field';

export interface CheckboxProps {
  checked?: boolean | 'indeterminate';
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  /** Visible label (clickable). Omit only when an external label is wired with `id`/`aria-label`. */
  label?: ReactNode;
  description?: ReactNode;
  name?: string;
  value?: string;
  id?: string;
  disabled?: boolean;
  required?: boolean;
  invalid?: boolean;
  className?: string;
  'aria-label'?: string;
  /** Extra description ids (e.g. an error message rendered next to the checkbox). */
  'aria-describedby'?: string;
  ref?: Ref<HTMLButtonElement>;
}

export function Checkbox({
  checked,
  defaultChecked,
  onCheckedChange,
  label,
  description,
  id: givenId,
  invalid,
  className,
  'aria-describedby': ariaDescribedBy,
  ...props
}: CheckboxProps) {
  const autoId = useId();
  // Inside a <FormField> the checkbox takes the field's id (its label) and error / help text.
  const field = useFieldControl({
    id: givenId,
    invalid,
    required: props.required,
    'aria-describedby': ariaDescribedBy,
  });
  const id = field.id ?? `checkbox-${autoId}`;
  const descriptionId = description ? `${id}-description` : undefined;
  const describedBy = [descriptionId, field['aria-describedby']].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('flex items-start gap-3', className)}>
      <RadixCheckbox.Root
        id={id}
        checked={checked}
        defaultChecked={defaultChecked}
        onCheckedChange={(state) => onCheckedChange?.(state === true)}
        aria-describedby={describedBy}
        aria-invalid={field['aria-invalid']}
        aria-required={field['aria-required']}
        className={cn(
          'focus-ring mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-[5px] border transition-colors duration-150',
          'data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary',
          'disabled:cursor-not-allowed disabled:opacity-50',
          field.invalid ? 'border-danger' : 'border-border-strong hover:border-white/40',
        )}
        {...props}
      >
        <RadixCheckbox.Indicator className="text-white">
          {checked === 'indeterminate' ? (
            <Minus className="size-3.5" strokeWidth={3} aria-hidden="true" />
          ) : (
            <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />
          )}
        </RadixCheckbox.Indicator>
      </RadixCheckbox.Root>
      {(label || description) && (
        <div className="grid gap-0.5">
          {label && (
            <label htmlFor={id} className="cursor-pointer text-sm leading-6 text-fg">
              {label}
            </label>
          )}
          {description && (
            <p id={descriptionId} className="text-xs text-muted">
              {description}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
