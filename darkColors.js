import colors from 'tailwindcss/colors';
import plugin from 'tailwindcss/plugin';

/**
 * 深色模式：跟著手機或電腦的系統設定自動切換。
 * 元件照常寫淺色的 class（bg-white、text-gray-600…），這裡把它們換成 CSS 變數，深色時改用下表的顏色。
 * 同一個顏色當背景和當文字時要換成不同的顏色，所以依用途分開列；沒有列出的顏色（例如主要按鈕、
 * 中獎卡片、本來就是深色的掃描視窗）兩種模式都一樣。新增 class 時，淺色背景與深色文字要在這裡補上。
 */
const PAGE = '#111827';
const CARD = '#1f2937';

export const DARK = {
  backgroundColor: {
    white: CARD,
    gray: { 50: '#293548', 100: '#374151', 200: '#465265', 300: '#556277' },
    slate: { 100: '#334155' },
    indigo: { 50: '#2b3160', 100: '#363d78' },
    blue: { 50: '#1c3354', 100: '#23446f', 200: '#2f5488' },
    green: { 50: '#12372a', 100: '#14492f' },
    amber: { 50: '#40300f', 100: '#543f10' },
    yellow: { 100: '#4d3d0a' },
    orange: { 50: '#43280f', 100: '#5a3210', 200: '#7a4312' },
    red: { 50: '#4a1d1f', 100: '#5f2325' },
  },
  textColor: {
    gray: { 500: '#a8b1bf', 600: '#c3cad5', 700: '#d7dce4', 800: '#f1f3f6', 900: '#ffffff' },
    slate: { 700: '#cbd5e1' },
    indigo: { 600: '#a5b4fc', 700: '#b9c4fd' },
    blue: { 600: '#93c5fd', 700: '#93c5fd', 800: '#bfdbfe', 900: '#dbeafe' },
    green: { 600: '#86efac', 700: '#86efac', 800: '#a7f3c0' },
    amber: { 600: '#fcd34d', 700: '#fcd34d', 800: '#fde08a', 900: '#fdeab0' },
    yellow: { 800: '#fde68a' },
    orange: { 700: '#fdba74', 800: '#fdc997' },
    red: { 500: '#f87171', 600: '#fca5a5', 700: '#fcaeae' },
  },
  borderColor: {
    gray: { 100: '#374151', 200: '#4b5563', 300: '#6b7280' },
    slate: { 200: '#475569' },
    indigo: { 100: '#4c5399', 200: '#5b63b7' },
    blue: { 200: '#2f5488' },
    amber: { 200: '#6b4e12', 300: '#a16207' },
    orange: { 200: '#7a4a1c', 300: '#a3602a' },
    red: { 200: '#7f3033' },
  },
  ringColor: { indigo: { 100: '#4c5399', 200: '#4c5399' }, orange: { 200: '#7a4a1c' } },
  gradientColorStops: {
    white: PAGE,
    indigo: { 50: PAGE, 600: '#a5b4fc' },
    purple: { 50: '#1d1730', 600: '#d8b4fe' },
    yellow: { 50: '#3a2f12' },
    orange: { 50: '#43280f' },
  },
};

const channels = (hex) => {
  const full = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, '$&$&') : hex;
  return [1, 3, 5].map(start => parseInt(full.slice(start, start + 2), 16)).join(' ');
};

/** 每一種「用途＋顏色＋深淺」對應一個變數 */
const entries = Object.entries(DARK).flatMap(([property, palette]) =>
  Object.entries(palette).flatMap(([color, shades]) =>
    typeof shades === 'string'
      ? [{ property, color, light: colors[color], dark: shades }]
      : Object.entries(shades).map(([shade, dark]) => ({ property, color, shade, light: colors[color][shade], dark }))));

const variable = ({ property, color, shade }) => `--${property.replace(/[A-Z].*/, '')}-${color}${shade ? `-${shade}` : ''}`;

/** 放進 tailwind.config.js 的 theme.extend */
export const themeColors = () => {
  const theme = {};
  for (const entry of entries) {
    const palette = (theme[entry.property] ??= {});
    const value = `rgb(var(${variable(entry)}) / <alpha-value>)`;
    if (entry.shade) (palette[entry.color] ??= {})[entry.shade] = value;
    else palette[entry.color] = value;
  }
  return theme;
};

const variables = (mode) => Object.fromEntries(entries.map(entry => [variable(entry), channels(entry[mode])]));

export const darkColorsPlugin = plugin(({ addBase }) => addBase({
  ':root': { 'color-scheme': 'light dark', '--page': '243 244 246', '--field': '255 255 255', ...variables('light') },
  '@media (prefers-color-scheme: dark)': { ':root': { '--page': channels(PAGE), '--field': channels(PAGE), ...variables('dark') } },
}));
