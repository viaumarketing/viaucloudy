# @viaucloudy/design-tokens

The ViauCloudy design language, shared by every client: colours, gradients, type, spacing, radii, motion, TV
sizing and breakpoints.

- **TypeScript** (`import { colors, gradients } from '@viaucloudy/design-tokens'`) for React Native (phone, tablet,
  TV) and anything else that styles from JS.
- **CSS variables** (`@import '@viaucloudy/design-tokens/theme.css'`, `--vc-*`) for the web app and web-based TV
  apps. `apps/web/src/app/globals.css` maps them into the Tailwind theme (`bg-surface`, `text-subtle`,
  `bg-primary-fill`, ...).
- **Brand assets** (logo, app icons, social card): [`assets/README.md`](assets/README.md).

`src/theme.css` mirrors `src/index.ts`: camelCase becomes kebab-case (`textSubtle` → `--vc-text-subtle`), except
`background` → `--vc-bg`, `backgroundAlt` → `--vc-bg-alt` and `focusRing` → `--vc-focus`; gradients are
`--vc-gradient-*`. Change both files together; the tests fail when they drift apart.

## Contrast rules (WCAG 2.x AA)

`pnpm --filter @viaucloudy/design-tokens test` checks every pairing below.

| Use                                  | Tokens                                                                                                                                     | Minimum |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ------- |
| Text on any surface                  | `text`, `textMuted`, `textSubtle`, `primary`, `primaryHover`, `success`, `warning`, `danger`, `highlight` on `background` … `surfaceHover` | 4.5:1   |
| Labels on filled controls            | `onPrimary` on `primaryFill` / `primaryFillHover` / `primaryFillPressed`                                                                   | 4.5:1   |
| Destructive buttons                  | `onDanger` on `dangerFill` / `dangerFillHover` / `dangerFillPressed`                                                                       | 4.5:1   |
| Badges on the highlight colour       | `onHighlight` on `highlight`                                                                                                               | 4.5:1   |
| White labels on the brand gradient   | `onPrimary` on `gradients.brandFill` (every point)                                                                                         | 4.5:1   |
| Gradient headline text               | `gradients.brandText` (every point) on every surface                                                                                       | 4.5:1   |
| Focus rings, borders, gradient stops | `focusRing`, `primary`, `secondary` on every surface                                                                                       | 3:1     |
| Progress bars                        | `primary` fill on `progressTrack` over `background`                                                                                        | 3:1     |
| Text on scrims over bright artwork   | `text` on `overlay`; `text` / `textMuted` on the dark ends of `heroSide` / `cardShade` (over white)                                        | 4.5:1   |

In practice:

- **Never put white labels on `primary`, `danger` or `gradients.brand`** (3.1–3.2:1). Filled buttons, the skip
  link, selected chips, badges and avatar initials use `primaryFill` / `dangerFill` / `gradients.brandFill`.
  `primary` and `danger` stay the colours for text, links, icons, borders and rings on dark surfaces.
- `primaryPressed` and `secondary` are for icons, borders and accents, not body text.
- TV focus states: `focusRing` outline at `tv.focusBorderWidth`, plus `tv.focusScale`.
