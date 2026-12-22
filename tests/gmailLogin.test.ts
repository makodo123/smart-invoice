// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

type TokenConfig = { callback: (response: any) => void; error_callback: (error: any) => void };

/** 假的 Google 登入元件：記下 initTokenClient 收到的設定，由測試決定授權結果 */
const mockGoogle = (grantedAllScopes = true) => {
  let config: TokenConfig | null = null;
  vi.stubGlobal('google', {
    accounts: {
      oauth2: {
        initTokenClient: (c: TokenConfig) => { config = c; return { requestAccessToken: () => {} }; },
        hasGrantedAllScopes: () => grantedAllScopes,
        revoke: (_token: string, done: () => void) => done(),
      },
    },
  });
  return () => config!;
};

const loadGmail = async () => {
  vi.resetModules();
  return import('../services/gmail');
};

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Gmail 登入', () => {
  test('Google 登入元件沒有載入時丟出 GoogleLoginUnavailableError', async () => {
    const gmail = await loadGmail();
    expect(() => gmail.initTokenClient('id', () => {})).toThrow(gmail.GoogleLoginUnavailableError);
  });

  test('授權成功：回傳 token', async () => {
    const getConfig = mockGoogle(true);
    const gmail = await loadGmail();
    const onToken = vi.fn();
    const onError = vi.fn();
    gmail.initTokenClient('id', onToken, onError);
    getConfig().callback({ access_token: 'tok' });
    expect(onToken).toHaveBeenCalledWith('tok');
    expect(onError).not.toHaveBeenCalled();
  });

  test('沒有勾選讀取郵件的權限：回報 scope_not_granted，不算登入', async () => {
    const getConfig = mockGoogle(false);
    const gmail = await loadGmail();
    const onToken = vi.fn();
    const onError = vi.fn();
    gmail.initTokenClient('id', onToken, onError);
    getConfig().callback({ access_token: 'tok' });
    expect(onError).toHaveBeenCalledWith('scope_not_granted');
    expect(onToken).not.toHaveBeenCalled();
  });

  test('按取消、關閉視窗、彈出視窗被擋：分別回報原因', async () => {
    const getConfig = mockGoogle(true);
    const gmail = await loadGmail();
    const onError = vi.fn();
    gmail.initTokenClient('id', () => {}, onError);
    getConfig().callback({ error: 'access_denied' });
    getConfig().error_callback({ type: 'popup_closed' });
    getConfig().error_callback({ type: 'popup_failed_to_open' });
    getConfig().error_callback({ type: 'unknown' });
    expect(onError.mock.calls.map(call => call[0])).toEqual(['cancelled', 'cancelled', 'popup_blocked', 'unknown']);
  });

  test('Gmail 回應權限不足（403）：當成需要重新授權，並說明要勾選權限', async () => {
    const getConfig = mockGoogle(true);
    const gmail = await loadGmail();
    gmail.initTokenClient('id', () => {});
    getConfig().callback({ access_token: 'tok' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ error: { code: 403, message: 'Request had insufficient authentication scopes.', status: 'PERMISSION_DENIED' } }),
      { status: 403 },
    )));
    const error = await gmail.fetchInvoiceEmails('q').catch(e => e);
    expect(error).toBeInstanceOf(gmail.GmailAuthError);
    expect(error.kind).toBe('scope');
    expect(error.message).toContain('勾選');
  });

  test('403 的 status 是 PERMISSION_DENIED 但不是權限不足（例如 Gmail API 未啟用）：不叫使用者重新勾選權限', async () => {
    const getConfig = mockGoogle(true);
    const gmail = await loadGmail();
    gmail.initTokenClient('id', () => {});
    getConfig().callback({ access_token: 'tok' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ error: { code: 403, message: 'Gmail API has not been used in project before or it is disabled.', status: 'PERMISSION_DENIED' } }),
      { status: 403 },
    )));
    const error = await gmail.fetchInvoiceEmails('q').catch(e => e);
    expect(error).not.toBeInstanceOf(gmail.GmailAuthError);
    expect(error.message).toContain('HTTP 403');
  });

  test('其他 403（例如用量限制）維持一般錯誤', async () => {
    const getConfig = mockGoogle(true);
    const gmail = await loadGmail();
    gmail.initTokenClient('id', () => {});
    getConfig().callback({ access_token: 'tok' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 403, message: 'User rate limit exceeded.' } }), { status: 403 })));
    const error = await gmail.fetchInvoiceEmails('q').catch(e => e);
    expect(error).not.toBeInstanceOf(gmail.GmailAuthError);
    expect(error.message).toContain('HTTP 403');
  });
});
