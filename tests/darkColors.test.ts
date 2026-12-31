import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { DARK } from '../darkColors.js';

const palettes = DARK as unknown as Record<string, Record<string, string | Record<string, string>>>;
const source = [...readdirSync('components').map(file => `components/${file}`), 'App.tsx'].map(file => readFileSync(file, 'utf8')).join('\n');

/** 兩種模式都一樣的顏色：中獎卡片的深黃色字 */
const SAME_IN_BOTH = ['text-yellow-900'];

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16) / 255).map(value => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);

describe('深色模式', () => {
  test('元件用到的淺色背景與深色文字都有對應的深色', () => {
    const missing = new Set<string>();
    for (const [name, property, color, shade] of source.matchAll(/\b(bg|text)-([a-z]+)-(\d+)\b/g)) {
      const isLightBackground = property === 'bg' && Number(shade) <= 200;
      const isDarkText = property === 'text' && Number(shade) >= 600;
      if ((isLightBackground || isDarkText) && !SAME_IN_BOTH.includes(name)) {
        const palette = palettes[property === 'bg' ? 'backgroundColor' : 'textColor'][color];
        if (!palette || !(palette as Record<string, string>)[shade]) missing.add(name);
      }
    }
    expect([...missing]).toEqual([]);
  });

  test('一般文字在卡片與淺灰區塊上都看得清楚（對比至少 4.5）', () => {
    const { white, gray } = palettes.backgroundColor as { white: string; gray: Record<string, string> };
    for (const text of Object.values(palettes.textColor.gray)) {
      for (const background of [white, gray[50], gray[100]]) expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
