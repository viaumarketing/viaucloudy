import { Text as RNText, StyleSheet, type TextProps, type TextStyle } from 'react-native';
import { colors, fonts } from './theme';

export type TextVariant =
  'hero' | 'display' | 'title' | 'heading' | 'body' | 'bodyStrong' | 'label' | 'caption' | 'overline';

export interface AppTextProps extends TextProps {
  variant?: TextVariant;
  tone?: 'default' | 'muted' | 'subtle' | 'primary' | 'danger' | 'success' | 'highlight' | 'inverse';
  align?: TextStyle['textAlign'];
}

const TONES = {
  default: colors.text,
  muted: colors.textMuted,
  subtle: colors.textSubtle,
  primary: colors.primaryHover,
  danger: colors.danger,
  success: colors.success,
  highlight: colors.highlight,
  inverse: colors.onHighlight,
} as const;

/** Text in the ViauCloudy type scale (Plus Jakarta Sans for display sizes, Inter for UI text). */
export function Text({ variant = 'body', tone = 'default', align, style, ...rest }: AppTextProps) {
  const headingRole = variant === 'hero' || variant === 'display' || variant === 'title';
  return (
    <RNText
      accessibilityRole={headingRole ? 'header' : undefined}
      maxFontSizeMultiplier={1.6}
      {...rest}
      style={[styles[variant], { color: TONES[tone] }, align ? { textAlign: align } : null, style]}
    />
  );
}

const styles = StyleSheet.create({
  hero: { fontFamily: fonts.displayHeavy, fontSize: 34, lineHeight: 40, letterSpacing: -0.5 },
  display: { fontFamily: fonts.displayHeavy, fontSize: 28, lineHeight: 34, letterSpacing: -0.3 },
  title: { fontFamily: fonts.display, fontSize: 22, lineHeight: 28 },
  heading: { fontFamily: fonts.display, fontSize: 18, lineHeight: 24 },
  body: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 22 },
  bodyStrong: { fontFamily: fonts.semibold, fontSize: 15, lineHeight: 22 },
  label: { fontFamily: fonts.semibold, fontSize: 14, lineHeight: 20 },
  caption: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 16 },
  overline: {
    fontFamily: fonts.bold,
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
});
