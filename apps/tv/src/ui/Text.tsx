import { Text as RNText, type TextProps as RNTextProps, type TextStyle } from 'react-native';
import { colors, fonts, type, u, type TypeVariant } from './theme';

type Tone = 'default' | 'muted' | 'subtle' | 'primary' | 'danger' | 'success' | 'warning' | 'onLight' | 'highlight';
type Weight = 'regular' | 'medium' | 'semibold' | 'bold' | 'display' | 'displayHeavy';

const toneColor: Record<Tone, string> = {
  default: colors.text,
  muted: colors.textMuted,
  subtle: colors.textSubtle,
  primary: colors.primary,
  danger: colors.danger,
  success: colors.success,
  warning: colors.warning,
  onLight: colors.onLight,
  highlight: colors.highlight,
};

const defaultWeight: Record<TypeVariant, Weight> = {
  caption: 'medium',
  body: 'regular',
  bodyLarge: 'regular',
  label: 'semibold',
  title: 'semibold',
  heading: 'display',
  display: 'displayHeavy',
  hero: 'displayHeavy',
};

export interface TextProps extends RNTextProps {
  variant?: TypeVariant;
  tone?: Tone;
  weight?: Weight;
  align?: TextStyle['textAlign'];
}

/** Text in the 10-foot type scale (sizes in design px, scaled with `u`). */
export function Text({ variant = 'body', tone = 'default', weight, align, style, ...rest }: TextProps) {
  const scale = type[variant];
  return (
    <RNText
      allowFontScaling={false}
      {...rest}
      style={[
        {
          color: toneColor[tone],
          fontFamily: fonts[weight ?? defaultWeight[variant]],
          fontSize: u(scale.size),
          lineHeight: u(scale.line),
          textAlign: align,
        },
        style,
      ]}
    />
  );
}
