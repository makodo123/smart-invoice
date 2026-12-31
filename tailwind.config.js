import plugin from 'tailwindcss/plugin';
import { darkColorsPlugin, themeColors } from './darkColors.js';

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './App.tsx', './components/**/*.tsx'],
  theme: {
    extend: {
      ...themeColors(),
      keyframes: {
        'fade-in': {
          from: { opacity: '0', transform: 'translateY(4px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        'fade-in': 'fade-in 0.2s ease-out',
      },
    },
  },
  plugins: [
    darkColorsPlugin,
    // 手機橫放：高度不夠，掃描視窗改成左右排列
    plugin(({ addVariant }) => addVariant('landscape-phone', '@media (orientation: landscape) and (max-height: 560px)')),
  ],
};
