import { useMemo } from 'react';
import { View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { qrPath } from './qr';
import { u } from './theme';

/** A scannable QR code (dark modules on white, with the quiet zone) `size` design px wide. */
export function QRCode({ value, size = 280 }: { value: string; size?: number }) {
  const { path, size: modules } = useMemo(() => qrPath(value), [value]);
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`QR code for ${value}`}
      style={{ width: u(size), height: u(size), borderRadius: u(16), overflow: 'hidden', backgroundColor: '#FFFFFF' }}
    >
      <Svg width={u(size)} height={u(size)} viewBox={`0 0 ${modules} ${modules}`}>
        <Rect x={0} y={0} width={modules} height={modules} fill="#FFFFFF" />
        <Path d={path} fill="#07090F" />
      </Svg>
    </View>
  );
}
