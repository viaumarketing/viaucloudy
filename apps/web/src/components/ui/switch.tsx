'use client';

import { Switch as RadixSwitch } from 'radix-ui';
import { useId, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { useFieldControl } from './form-field';

export interface SwitchProps {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  label?: ReactNode;
  description?: ReactNode;
  name?: string;
  id?: string;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}

/** On/off toggle (role="switch"). With a label, the row reads "label … switch". */
export function Switch({ label, description, id: givenId, className, ...props }: SwitchProps) {
  const autoId = useId();
  // Inside a <FormField> the switch takes the field's id (its label) and error / help text.
  const field = useFieldControl({ id: givenId });
  const id = field.id ?? `switch-${autoId}`;
  const descriptionId = description ? `${id}-description` : undefined;
  const describedBy = [descriptionId, field['aria-describedby']].filter(Boolean).join(' ') || undefined;
  const control = (
    <RadixSwitch.Root
      id={id}
      aria-describedby={describedBy}
      aria-invalid={field['aria-invalid']}
      className={cn(
        'focus-ring relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors duration-200',
        'bg-white/15 data-[state=checked]:bg-primary disabled:cursor-not-allowed disabled:opacity-50',
        !label && className,
      )}
      {...props}
    >
      <RadixSwitch.Thumb className="pointer-events-none block size-5 translate-x-0.5 rounded-full bg-white shadow-md transition-transform duration-200 ease-brand data-[state=checked]:translate-x-[1.375rem]" />
    </RadixSwitch.Root>
  );
  if (!label) return control;
  return (
    <div className={cn('flex items-center justify-between gap-4', className)}>
      <div className="grid gap-0.5">
        <label htmlFor={id} className="cursor-pointer text-sm font-medium text-fg">
          {label}
        </label>
        {description && (
          <p id={descriptionId} className="text-xs text-muted">
            {description}
          </p>
        )}
      </div>
      {control}
    </div>
  );
}
