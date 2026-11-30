/** The focus ring's frame. Pure (no React Native imports), unit tested. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where the focus ring goes: around the content box (`layout`, relative to the pressable), `ring` px wide and
 * `ring / 2` px away from it. Drawn next to the content box, not inside it: cards and buttons clip their content
 * (overflow hidden), which would clip a ring drawn inside them.
 */
export function ringFrame(layout: Box, ring: number) {
  const outset = ring * 1.5;
  return { left: layout.x - outset, top: layout.y - outset, width: layout.width + outset * 2, height: layout.height + outset * 2 };
}
