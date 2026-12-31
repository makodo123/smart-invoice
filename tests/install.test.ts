// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15',
  android: 'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
  lineIphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/15.20.0',
  lineAndroid: 'Mozilla/5.0 (Linux; Android 16; Pixel 10; wv) AppleWebKit/537.36 Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36 Line/15.20.0/IAB',
  facebook: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/23B [FBAN/FBIOS;FBAV/540.0]',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
};

const load = async () => {
  vi.resetModules();
  const install = await import('../utils/install');
  install.listenForInstall();
  return install;
};

/** 模擬瀏覽器發出「可以安裝」事件 */
const offerInstall = (outcome: 'accepted' | 'dismissed') => {
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: vi.fn(async () => {}), userChoice: Promise.resolve({ outcome }) });
  window.dispatchEvent(event);
  return event;
};

beforeEach(() => vi.stubGlobal('matchMedia', () => ({ matches: false })));
afterEach(() => vi.unstubAllGlobals());

describe('安裝到手機桌面', () => {
  test('依瀏覽器決定安裝方式', async () => {
    const { detectInstallMode, isMobile } = await load();
    expect(detectInstallMode(UA.iphone, 5)).toBe('ios');
    expect(detectInstallMode(UA.ipad, 5)).toBe('ios');
    expect(detectInstallMode(UA.ipad, 0)).toBe('manual'); // 一般 Mac
    expect(detectInstallMode(UA.android, 5)).toBe('manual');
    expect(detectInstallMode(UA.lineIphone, 5)).toBe('line');
    expect(detectInstallMode(UA.lineAndroid, 5)).toBe('line');
    expect(detectInstallMode(UA.facebook, 5)).toBe('inApp');
    expect([UA.iphone, UA.android, UA.lineIphone].every(ua => isMobile(ua, 5))).toBe(true);
    expect([UA.windows, UA.ipad].some(ua => isMobile(ua, 0))).toBe(false);
  });

  test('可以一鍵安裝時，不顯示瀏覽器自己的提示，按下才安裝；取消後改為手動步驟', async () => {
    const { detectInstallMode, promptInstall } = await load();
    const event = offerInstall('dismissed');
    expect(event.defaultPrevented).toBe(true);
    expect(detectInstallMode(UA.android, 5)).toBe('prompt');
    await promptInstall();
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(detectInstallMode(UA.android, 5)).toBe('manual');
    await promptInstall(); // 事件已用過，不會出錯
    expect(event.prompt).toHaveBeenCalledTimes(1);
  });

  test('安裝完成或已從桌面開啟時不再提示', async () => {
    const first = await load();
    offerInstall('accepted');
    window.dispatchEvent(new Event('appinstalled'));
    expect(first.detectInstallMode(UA.android, 5)).toBe('installed');
    const second = await load();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    expect(second.detectInstallMode(UA.iphone, 5)).toBe('installed');
  });

  test('manifest 的圖示、捷徑與截圖都存在，截圖尺寸正確', () => {
    const dir = `${process.cwd()}/public/`;
    const manifest = JSON.parse(readFileSync(`${dir}manifest.webmanifest`, 'utf8'));
    for (const { src, sizes } of [...manifest.icons, ...manifest.screenshots, ...manifest.shortcuts.flatMap((item: { icons: object[] }) => item.icons)]) {
      const png = readFileSync(dir + src);
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(sizes);
    }
    expect(manifest.shortcuts.map((item: { url: string }) => item.url)).toEqual(['./#scan', './#barcode', './#numbers', './#records']);
  });
});
