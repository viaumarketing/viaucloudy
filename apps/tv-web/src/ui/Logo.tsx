import logoOnDark from '@viaucloudy/design-tokens/assets/logo/logo-on-dark.svg?url';
import mark from '@viaucloudy/design-tokens/assets/logo/mark.svg?url';

/** The ViauCloudy logo (horizontal, for dark backgrounds) from the shared brand assets. */
export function Logo({ width = 280, className }: { width?: number; className?: string }) {
  return <img src={logoOnDark} width={width} alt="ViauCloudy" className={className} draggable={false} />;
}

/** The "cloud play" mark alone. */
export function Mark({ size = 64, className }: { size?: number; className?: string }) {
  return <img src={mark} width={size} height={size} alt="" aria-hidden="true" className={className} draggable={false} />;
}
