import type { LucideIcon } from 'lucide-react-native';
import { colors, u } from './theme';

/** A lucide icon at a design-px size (default 36). */
export function Icon({
  icon: Glyph,
  size = 36,
  color = colors.text,
  strokeWidth = 2.25,
}: {
  icon: LucideIcon;
  size?: number;
  color?: string;
  strokeWidth?: number;
}) {
  return <Glyph size={u(size)} color={color} strokeWidth={strokeWidth} />;
}
