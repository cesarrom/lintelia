import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { Platform, useColorScheme } from 'react-native';
import { definition, institution } from './generated/definition';

const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
const rgb = (hex: string): [number, number, number] => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return [37, 99, 235];
  return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)];
};
const toHex = (c: number[]) => `#${c.map((v) => clamp(v).toString(16).padStart(2, '0')).join('')}`;
/** A colour mixed with another (0: the first, 1: the second). */
export const mix = (a: string, b: string, t: number) => { const [x, y] = [rgb(a), rgb(b)]; return toHex(x.map((v, i) => v + (y[i] - v) * t)); };
/** White or dark text, whichever reads better on the colour. */
export const onColor = (hex: string) => { const [r, g, b] = rgb(hex).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.42 ? '#0b1020' : '#ffffff'; };

export interface Theme {
  dark: boolean; primary: string; onPrimary: string; primarySoft: string; accent: string; onAccent: string; canvas: string; card: string; border: string; text: string; muted: string; subtle: string;
  success: string; successSoft: string; warning: string; warningSoft: string; danger: string; dangerSoft: string; info: string; infoSoft: string; radius: number; buttonRadius: number; font: string | undefined;
}

const FONTS: Record<string, string | undefined> = {
  system: undefined, serif: Platform.select({ ios: 'Georgia', android: 'serif', default: 'Georgia, serif' }), mono: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
  humanist: Platform.select({ ios: 'Gill Sans', android: 'sans-serif', default: undefined }), geometric: Platform.select({ ios: 'Avenir', android: 'sans-serif-medium', default: undefined }), rounded: Platform.select({ ios: 'Arial Rounded MT Bold', android: 'sans-serif', default: undefined }),
};

function build(dark: boolean): Theme {
  const t = definition.theme ?? {};
  const primary = t.primary || institution.primary || '#2563eb';
  const brand = dark ? mix(primary, '#ffffff', 0.14) : primary;
  const base = dark ? '#0c0f17' : '#ffffff';
  const radius = t.radius === 'soft' ? 20 : t.radius === 'sharp' ? 6 : 14;
  const accent = t.accent || brand;
  return {
    dark, primary: brand, onPrimary: onColor(brand), primarySoft: mix(brand, base, dark ? 0.8 : 0.89), accent, onAccent: onColor(accent),
    canvas: dark ? '#0c0f17' : t.background || '#f6f7fb', card: dark ? '#151926' : '#ffffff', border: dark ? '#262c3d' : '#e6e8f0', text: dark ? '#f2f4fa' : '#0f1424', muted: dark ? '#98a1b8' : '#626b80', subtle: dark ? '#1d2233' : '#f1f3f8',
    success: dark ? '#34c38a' : '#12805c', successSoft: dark ? '#10302a' : '#e4f4ee', warning: dark ? '#f0b04a' : '#a35c07', warningSoft: dark ? '#33280f' : '#fdf3e0', danger: dark ? '#f3727f' : '#c4283a', dangerSoft: dark ? '#35151c' : '#fdeaec', info: dark ? '#63a9f5' : '#1d6fc4', infoSoft: dark ? '#10233b' : '#e7f1fc',
    radius, buttonRadius: t.buttonShape === 'pill' ? 999 : t.buttonShape === 'square' ? 3 : Math.max(8, radius - 2), font: FONTS[t.font ?? 'system'],
  };
}

const Context = createContext<Theme>(build(false));
export function ThemeProvider({ children }: { children: ReactNode }) {
  const device = useColorScheme();
  const scheme = definition.theme?.colorScheme ?? 'auto';
  const dark = scheme === 'dark' || (scheme === 'auto' && device === 'dark');
  const theme = useMemo(() => build(dark), [dark]);
  return <Context.Provider value={theme}>{children}</Context.Provider>;
}
export const useTheme = () => useContext(Context);
