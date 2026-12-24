import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, test } from 'vitest';
import { checkInvoiceFeed } from '../scripts/invoiceFeed.mjs';

const feed = readFileSync('public/invoice.xml', 'utf8');
const insert = (content: string) => feed.replace('</rss>', `${content}</rss>`);

describe('官方獎號檔存入網站前的檢查', () => {
  test('目前的官方檔案可以通過，回傳最新期別', () => {
    expect(checkInvoiceFeed(feed)).toMatch(/^\d+年 \d+~\d+月$/);
  });

  test('只多了一般 RSS 常見的命名空間時照常更新', () => {
    expect(() => checkInvoiceFeed(feed.replace('<rss ', '<rss xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/" '))).not.toThrow();
  });

  test.each([
    ['XHTML 程式', insert('<x:script xmlns:x="http://www.w3.org/1999/xhtml">alert(1)</x:script>')],
    ['SVG 程式', insert('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')],
    ['以字元編碼隱藏網址', insert('<x:script xmlns:x="http://www.w3.org/1999/&#120;html">alert(1)</x:script>')],
    ['夾在註解與 CDATA 之間', insert('<!-- <![CDATA[ --><x:script xmlns:x="http://www.w3.org/1999/xhtml">alert(1)</x:script><!-- ]]> -->')],
    ['安全的命名空間後面再加一個', insert('<x:script xmlns:a="http://www.w3.org/2005/Atom" xmlns:x="http://www.w3.org/1999/xhtml">alert(1)</x:script>')],
    ['DOCTYPE', feed.replace('<rss', '<!DOCTYPE rss [<!ENTITY a "b">]><rss')],
    ['樣式表', feed.replace('<rss', '<?xml-stylesheet type="text/xsl" href="https://evil.example/x.xsl"?><rss')],
    ['其他編碼', feed.replace(/encoding="utf-8"/i, 'encoding="ISO-2022-JP"')],
  ])('拒絕：%s', (_, xml) => {
    expect(xml).not.toBe(feed);
    expect(() => checkInvoiceFeed(xml)).toThrow('保留原有快照');
  });

  test('拒絕獎號不完整的檔案', () => {
    expect(() => checkInvoiceFeed(feed.replace(/\d{8}/, ''))).toThrow('不完整');
  });
});

test('離線程式更新時只刪除自己的舊快取，不動同網域其他網站的', async () => {
  const names = ['shell-v5', 'assets-v5', 'smart-invoice-shell-v0', 'other-site-cache', 'shell-v9', 'workbox-precache'];
  const handlers: Record<string, (event: { waitUntil: (work: Promise<unknown>) => void }) => void> = {};
  const self = {
    registration: { scope: 'https://example.github.io/smart-invoice/' },
    clients: { claim: async () => {} },
    addEventListener: (type: string, handler: (typeof handlers)[string]) => { handlers[type] = handler; },
  };
  const caches = { keys: async () => [...names], delete: async (name: string) => names.splice(names.indexOf(name), 1).length > 0 };
  runInNewContext(readFileSync('public/sw.js', 'utf8'), { self, caches, URL });
  let done: Promise<unknown> = Promise.resolve();
  handlers.activate({ waitUntil: work => { done = work; } });
  await done;
  expect(names).toEqual(['other-site-cache', 'shell-v9', 'workbox-precache']);
});
