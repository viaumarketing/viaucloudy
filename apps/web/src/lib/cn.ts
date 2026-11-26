import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/** tailwind-merge that knows the custom theme values from globals.css. */
const merge = extendTailwindMerge({
  extend: {
    theme: {
      shadow: ['popover', 'card', 'glow'],
      animate: [
        'fade-in',
        'fade-out',
        'pop-in',
        'pop-out',
        'slide-in-right',
        'slide-out-right',
        'slide-in-left',
        'slide-out-left',
        'slide-in-bottom',
        'slide-out-bottom',
        'toast-in',
        'shimmer',
      ],
    },
  },
});

/** Joins class names; later Tailwind classes win over conflicting earlier ones (`cn('p-2', 'p-4')` → `p-4`). */
export function cn(...inputs: ClassValue[]): string {
  return merge(clsx(inputs));
}
