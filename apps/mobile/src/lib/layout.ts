import { useWindowDimensions } from 'react-native';
import { computeLayout, type AppLayout } from './layoutMath';

export { computeLayout, gridCellWidth, type AppLayout } from './layoutMath';

export function useAppLayout(): AppLayout {
  const { width, height } = useWindowDimensions();
  return computeLayout(width, height);
}
