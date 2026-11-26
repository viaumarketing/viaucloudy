'use client';

import { CircleCheck, CircleExclamationPoint, Info, TriangleExclamationPoint, X } from 'lucide-react';
import { Toast as RadixToast } from 'radix-ui';
import { createContext, useContext, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { cn } from '@/lib/cn';

export type ToastVariant = 'default' | 'success' | 'error' | 'warning' | 'info';

export interface ToastOptions {
  title: ReactNode;
  description?: ReactNode;
  variant?: ToastVariant;
  /** Milliseconds before auto-dismiss (default 5 s; errors 8 s). `Infinity` keeps it until dismissed. */
  duration?: number;
  action?: {
    label: string;
    onClick: () => void;
    /** Describes the action for screen readers. */ altText?: string;
  };
  /** Re-using an id replaces that toast instead of stacking a duplicate. */
  id?: string;
}

export interface ToastItem extends ToastOptions {
  id: string;
  open: boolean;
}

const MAX_TOASTS = 4;
const EXIT_MS = 200;

/** Framework-agnostic toast queue (React subscribes with useSyncExternalStore). */
export class ToastStore {
  private items: ToastItem[] = [];
  private listeners = new Set<() => void>();
  private seq = 0;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.items;

  show = (options: ToastOptions): string => {
    const id = options.id ?? `toast-${++this.seq}`;
    const item: ToastItem = { ...options, id, open: true };
    const others = this.items.filter((t) => t.id !== id);
    this.set([...others, item].slice(-MAX_TOASTS));
    return id;
  };

  dismiss = (id?: string) => {
    if (!this.items.some((t) => t.open && (id === undefined || t.id === id))) return;
    this.set(this.items.map((t) => (id === undefined || t.id === id ? { ...t, open: false } : t)));
    setTimeout(
      () => this.set(this.items.filter((t) => t.open || (id !== undefined && t.id !== id))),
      EXIT_MS,
    );
  };

  private set(items: ToastItem[]) {
    this.items = items;
    for (const listener of this.listeners) listener();
  }
}

const ToastContext = createContext<ToastStore | null>(null);

const ICONS: Record<ToastVariant, ReactNode> = {
  default: null,
  success: <CircleCheck className="size-5 text-success" aria-hidden="true" />,
  error: <CircleExclamationPoint className="size-5 text-danger" aria-hidden="true" />,
  warning: <TriangleExclamationPoint className="size-5 text-warning" aria-hidden="true" />,
  info: <Info className="size-5 text-primary" aria-hidden="true" />,
};

function ToastView({ item, store }: { item: ToastItem; store: ToastStore }) {
  const variant = item.variant ?? 'default';
  const duration = item.duration ?? (variant === 'error' ? 8000 : 5000);
  return (
    <RadixToast.Root
      open={item.open}
      onOpenChange={(open) => !open && store.dismiss(item.id)}
      duration={duration}
      type={variant === 'error' || variant === 'warning' ? 'foreground' : 'background'}
      className={cn(
        'group pointer-events-auto relative flex w-full items-start gap-3 overflow-hidden rounded-lg border border-border bg-surface-elevated/95 p-4 pr-10 shadow-popover backdrop-blur-xl',
        'data-[state=open]:animate-toast-in data-[state=closed]:animate-fade-out',
        'data-[swipe=move]:translate-x-[var(--radix-toast-swipe-move-x)] data-[swipe=cancel]:translate-x-0 data-[swipe=cancel]:transition-transform data-[swipe=end]:animate-slide-out-right',
        variant === 'error' && 'border-danger/40',
      )}
    >
      {ICONS[variant]}
      <div className="grid flex-1 gap-1">
        <RadixToast.Title className="text-sm font-semibold text-fg">{item.title}</RadixToast.Title>
        {item.description && (
          <RadixToast.Description className="text-sm text-muted">{item.description}</RadixToast.Description>
        )}
        {item.action && (
          <RadixToast.Action
            altText={item.action.altText ?? item.action.label}
            onClick={item.action.onClick}
            className="focus-ring mt-1 w-fit rounded-md bg-white/10 px-3 py-1.5 text-xs font-semibold text-fg hover:bg-white/16"
          >
            {item.action.label}
          </RadixToast.Action>
        )}
      </div>
      <RadixToast.Close
        aria-label="Dismiss notification"
        className="focus-ring absolute top-3 right-3 inline-flex size-6 items-center justify-center rounded-md text-muted hover:bg-white/8 hover:text-fg"
      >
        <X className="size-4" aria-hidden="true" />
      </RadixToast.Close>
    </RadixToast.Root>
  );
}

/** Mount once near the root (Providers does). Renders the toast viewport (bottom right, above everything). */
export function ToastProvider({ children, store: given }: { children: ReactNode; store?: ToastStore }) {
  const [store] = useState(() => given ?? new ToastStore());
  const items = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return (
    <ToastContext.Provider value={store}>
      <RadixToast.Provider swipeDirection="right" label="Notification">
        {children}
        {items.map((item) => (
          <ToastView key={item.id} item={item} store={store} />
        ))}
        <RadixToast.Viewport className="fixed right-0 bottom-0 z-[80] flex max-h-dvh w-full flex-col gap-2 p-4 outline-none sm:max-w-sm" />
      </RadixToast.Provider>
    </ToastContext.Provider>
  );
}

export interface ToastApi {
  toast: (options: ToastOptions) => string;
  success: (title: ReactNode, description?: ReactNode) => string;
  error: (title: ReactNode, description?: ReactNode) => string;
  info: (title: ReactNode, description?: ReactNode) => string;
  dismiss: (id?: string) => void;
}

export function useToast(): ToastApi {
  const store = useContext(ToastContext);
  if (!store) throw new Error('useToast() must be used inside <ToastProvider>');
  return useMemo(
    () => ({
      toast: store.show,
      success: (title, description) => store.show({ title, description, variant: 'success' }),
      error: (title, description) => store.show({ title, description, variant: 'error' }),
      info: (title, description) => store.show({ title, description, variant: 'info' }),
      dismiss: store.dismiss,
    }),
    [store],
  );
}
