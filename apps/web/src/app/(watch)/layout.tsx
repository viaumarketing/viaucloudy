import type { ReactNode } from 'react';
import { Guard } from '@/components/guards/guard';

/** The streaming app: every page needs a signed-in session (nested layouts add access + profile checks). */
export default function WatchAreaLayout({ children }: { children: ReactNode }) {
  return <Guard require="account">{children}</Guard>;
}
