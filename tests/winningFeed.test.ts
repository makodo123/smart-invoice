// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { fetchLatestWinningNumbers, pickNewestFeed } from '../services/gemini';
import type { WinningNumbers } from '../types';
import { JUL_AUG, MAY_JUN } from './ui/fixtures';

const SEP_OCT: WinningNumbers = { period: '115年 09~10月', specialPrize: '97606522', grandPrize: '76160702', firstPrize: ['02096005', '28745017', '76740352'], additionalSixthPrize: [] };

const feed = (...periods: WinningNumbers[]) => `<?xml version="1.0"?><rss><channel>${periods.map(item => `
  <item><title><![CDATA[${item.period}]]></title>
  <description><![CDATA[<p>特別獎：${item.specialPrize}</p><p>特獎：${item.grandPrize}</p><p>頭獎：${item.firstPrize.join('、')}</p>]]></description></item>`).join('')}
</channel></rss>`;

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('獎號來源', () => {
  test('網站附帶的舊資料先回來時，仍採用 GitHub 上較新的一期', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.startsWith('https://raw.githubusercontent.com/')) {
        await delay(50);
        return new Response(feed(SEP_OCT, JUL_AUG, MAY_JUN));
      }
      if (url.endsWith('/invoice.xml') && !url.includes('/api/') && !url.startsWith('https://invoice.etax')) {
        return new Response(feed(JUL_AUG, MAY_JUN));
      }
      return new Response('', { status: 404 });
    }));
    const { data, source } = await fetchLatestWinningNumbers(true);
    expect(source).toBe('live');
    expect(data[0].period).toBe('115年 09~10月');
  });

  test('一樣新時採用最先回來的；較舊的不會取代較新的', () => {
    const first = [JUL_AUG, MAY_JUN];
    const same = [{ ...JUL_AUG }, MAY_JUN];
    expect(pickNewestFeed([first, same])).toBe(first);
    expect(pickNewestFeed([[SEP_OCT, JUL_AUG], first])[0].period).toBe('115年 09~10月');
  });
});
