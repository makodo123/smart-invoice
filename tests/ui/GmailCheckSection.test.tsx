// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { LIST } from './fixtures';

const setOnline = (online: boolean) => {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
};

/** Client ID 在模組載入時讀取，所以先設定環境變數再載入元件 */
const renderGmail = async (clientId: string, dev = true) => {
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', clientId);
  vi.stubEnv('DEV', dev);
  vi.resetModules();
  const { default: GmailCheckSection } = await import('../../components/GmailCheckSection');
  render(<GmailCheckSection winningNumbersList={LIST} selectedIndex={0} />);
};

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  localStorage.clear();
  setOnline(true);
});

describe('Gmail 對獎畫面', () => {
  test('網站沒有設定 Client ID：說明尚未開放，不顯示連結按鈕', async () => {
    await renderGmail('');
    expect(screen.getByText(/此網站尚未開放 Gmail 對獎/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '連結 Gmail 並自動對獎' })).not.toBeInTheDocument();
  });

  test('有設定 Client ID：顯示「對獎」用詞、連結按鈕與雲端發票提醒', async () => {
    await renderGmail('test-client.apps.googleusercontent.com');
    expect(screen.getByRole('heading', { name: 'Gmail 自動對獎' })).toBeInTheDocument();
    expect(screen.queryByText(/兌獎/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '連結 Gmail 並自動對獎' })).toBeEnabled();
    expect(screen.getByText(/一般獎項和雲端發票專屬獎都會比對/)).toBeInTheDocument();
    expect(screen.getByText(/財政部會主動通知/)).toBeInTheDocument();
    // 主要按鈕排在說明和進階設定前面
    const button = screen.getByRole('button', { name: '連結 Gmail 並自動對獎' });
    expect(button.compareDocumentPosition(screen.getByText(/進階搜尋設定/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('正式版已內建 Client ID：不顯示開發者設定', async () => {
    await renderGmail('test-client.apps.googleusercontent.com', false);
    expect(screen.queryByRole('button', { name: /開發者設定/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/redirect_uri_mismatch/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '連結 Gmail 並自動對獎' })).toBeEnabled();
  });

  test('本機開發：可展開開發者設定與排除說明', async () => {
    await renderGmail('test-client.apps.googleusercontent.com', true);
    fireEvent.click(screen.getByRole('button', { name: /開發者設定/ }));
    expect(screen.getByText(/redirect_uri_mismatch/)).toBeInTheDocument();
    expect(screen.getByText('設定 Google Client ID')).toBeInTheDocument();
  });

  test('正式版尚未設定 Client ID：仍保留開發者設定', async () => {
    await renderGmail('', false);
    expect(screen.getByRole('button', { name: /開發者設定/ })).toBeInTheDocument();
  });

  test('進階搜尋設定預設收合', async () => {
    await renderGmail('test-client.apps.googleusercontent.com');
    const details = screen.getByText(/進階搜尋設定/).closest('details');
    expect(details).not.toHaveAttribute('open');
  });

  test('離線時停用連結按鈕並說明需要網路', async () => {
    setOnline(false);
    await renderGmail('test-client.apps.googleusercontent.com');
    expect(screen.getByText(/目前離線，Gmail 對獎需要網路/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '連結 Gmail 並自動對獎' })).toBeDisabled();
  });

  test('網路恢復後自動解除停用', async () => {
    setOnline(false);
    await renderGmail('test-client.apps.googleusercontent.com');
    act(() => {
      setOnline(true);
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByText(/目前離線/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '連結 Gmail 並自動對獎' })).toBeEnabled();
  });

  test('Google 登入元件載入失敗：提示檢查網路或擋廣告外掛，不叫使用者改 Client ID', async () => {
    await renderGmail('test-client.apps.googleusercontent.com', false);
    fireEvent.click(screen.getByRole('button', { name: '連結 Gmail 並自動對獎' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/無法載入 Google 登入元件.*擋廣告/);
    expect(screen.queryByText(/Client ID/)).not.toBeInTheDocument();
  });

  test('授權時沒有勾選讀取郵件、或按取消：說明原因與下一步', async () => {
    let config: { callback: (r: any) => void; error_callback: (e: any) => void } | null = null;
    vi.stubGlobal('google', {
      accounts: { oauth2: {
        initTokenClient: (c: typeof config) => { config = c; return { requestAccessToken: () => {} }; },
        hasGrantedAllScopes: () => false,
      } },
    });
    await renderGmail('test-client.apps.googleusercontent.com', false);
    fireEvent.click(screen.getByRole('button', { name: '連結 Gmail 並自動對獎' }));
    act(() => config!.callback({ access_token: 'tok' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/沒有勾選讀取 Gmail 郵件的權限/);
    expect(screen.getByRole('button', { name: '連結 Gmail 並自動對獎' })).toBeInTheDocument();

    act(() => config!.error_callback({ type: 'popup_closed' }));
    expect(screen.getByRole('alert')).toHaveTextContent('已取消 Gmail 授權');
  });
});
