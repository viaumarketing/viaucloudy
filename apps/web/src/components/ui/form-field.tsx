'use client';

import { createContext, useContext, useId, type AriaAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

interface FieldContextValue {
  id: string;
  descriptionId: string | undefined;
  errorId: string | undefined;
  invalid: boolean;
  required: boolean;
}

const FieldContext = createContext<FieldContextValue | null>(null);

/**
 * Wires a control rendered inside <FormField> to its label, description and error: returns the `id`,
 * `aria-describedby`, `aria-invalid` and `aria-required` the control should spread. Explicit props win.
 */
export function useFieldControl(props: {
  id?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: AriaAttributes['aria-invalid'];
  invalid?: boolean;
  required?: boolean;
}) {
  const field = useContext(FieldContext);
  const describedBy = [props['aria-describedby'], field?.descriptionId, field?.errorId]
    .filter(Boolean)
    .join(' ');
  const invalid =
    props.invalid ??
    (props['aria-invalid'] === true || props['aria-invalid'] === 'true' || field?.invalid === true);
  return {
    id: props.id ?? field?.id,
    'aria-describedby': describedBy || undefined,
    'aria-invalid': invalid || undefined,
    'aria-required': props.required || field?.required || undefined,
    invalid,
  };
}

export interface FormFieldProps {
  label: ReactNode;
  /** Help text under the control. */
  description?: ReactNode;
  /** Error message (string) — marks the control invalid and is announced. */
  error?: string | null | false;
  required?: boolean;
  /** Visually hide the label (it stays accessible). */
  hideLabel?: boolean;
  /** Content to the right of the label (e.g. "Forgot password?"). */
  labelAside?: ReactNode;
  id?: string;
  className?: string;
  children: ReactNode;
}

/** Label + control + description + error, with the ARIA wiring done for the kit's controls. */
export function FormField({
  label,
  description,
  error,
  required = false,
  hideLabel,
  labelAside,
  id: givenId,
  className,
  children,
}: FormFieldProps) {
  const autoId = useId();
  const id = givenId ?? `field-${autoId}`;
  const descriptionId = description ? `${id}-description` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <FieldContext.Provider value={{ id, descriptionId, errorId, invalid: !!error, required }}>
      <div className={cn('flex flex-col gap-1.5', className)}>
        <div
          className={cn('flex items-baseline justify-between gap-3', hideLabel && !labelAside && 'sr-only')}
        >
          <label htmlFor={id} className={cn('text-sm font-medium text-fg', hideLabel && 'sr-only')}>
            {label}
            {required && (
              <span aria-hidden="true" className="ml-0.5 text-danger">
                *
              </span>
            )}
          </label>
          {labelAside}
        </div>
        {children}
        {description && !error && (
          <p id={descriptionId} className="text-xs text-muted">
            {description}
          </p>
        )}
        {description && error && (
          <p id={descriptionId} className="sr-only">
            {description}
          </p>
        )}
        {error && (
          <p id={errorId} role="alert" className="text-xs font-medium text-danger">
            {error}
          </p>
        )}
      </div>
    </FieldContext.Provider>
  );
}

/** Shared look of text-like controls (input, textarea, select trigger). */
export const controlClassName = (invalid: boolean, className?: string) =>
  cn(
    'w-full rounded-md border bg-white/[0.04] px-3 text-sm text-fg placeholder:text-subtle transition-colors duration-150',
    'hover:border-white/25 focus-visible:border-primary focus-visible:bg-white/[0.06] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus/60',
    'disabled:cursor-not-allowed disabled:opacity-50',
    invalid ? 'border-danger/80 hover:border-danger' : 'border-border-strong',
    className,
  );
