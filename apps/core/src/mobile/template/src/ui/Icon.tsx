import { useTheme } from '../theme';
import { ICONS } from './icons';

/** An icon by its name in the studio (`credit-card`). Only the icons the app uses are compiled in (icons.ts). */
export function Icon({ name, size = 20, color }: { name?: string | null; size?: number; color?: string }) {
  const t = useTheme();
  const Component = (name && ICONS[name]) || ICONS.circle;
  return <Component size={size} color={color ?? t.text} strokeWidth={2} />;
}
