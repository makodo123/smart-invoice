// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { QrScannerModal } from '../../components/QrScannerModal';
import * as qrScanner from '../../utils/qrScanner';

const renderModal = (isOpen = true) => {
  const onClose = vi.fn();
  render(<QrScannerModal isOpen={isOpen} onClose={onClose} onScanSuccess={() => null} hasApiKey={false} />);
  return { onClose };
};

beforeEach(() => {
  // 測試環境沒有相機，元件會記錄「Camera access failed」；這是預期的，不顯示在測試輸出
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('QR Code 掃描視窗', () => {
  test('沒開啟時不顯示', () => {
    renderModal(false);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('無法使用相機時說明原因，並提供重新啟動與上傳照片', async () => {
    // 測試環境沒有相機（navigator.mediaDevices 不存在）
    renderModal();
    expect(await screen.findByText(/無法存取相機/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重新啟動相機' })).toBeInTheDocument();
    // 掃描框不和錯誤說明疊在一起
    expect(document.querySelector('[data-scan-frame]')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /從相簿\/檔案選擇/ })).toBeInTheDocument();
  });

  test('提示掃描左側 QR Code', () => {
    renderModal();
    expect(screen.getByRole('status')).toHaveTextContent('請對準電子發票「左側」QR Code');
  });

  test('連續掃描的設定會記住', () => {
    renderModal();
    const checkbox = screen.getByRole('checkbox', { name: /連續掃描/ });
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(localStorage.getItem('qr_continuous_mode')).toBe('true');

    cleanup();
    renderModal();
    expect(screen.getByRole('checkbox', { name: /連續掃描/ })).toBeChecked();
  });

  test('關閉按鈕與取消按鈕都會關閉視窗', () => {
    const { onClose } = renderModal();
    fireEvent.click(screen.getByRole('button', { name: '關閉掃描視窗' }));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  test('相機無法使用時，標題旁的指示燈不再閃爍', async () => {
    renderModal();
    await screen.findByText(/無法存取相機/);
    const dot = screen.getByRole('heading', { name: '掃描電子發票 QR Code' }).previousElementSibling;
    expect(dot).toHaveClass('bg-gray-500');
    expect(dot).not.toHaveClass('animate-pulse');
  });

  test('照片裡是其他 QR Code（例如 LINE 官方帳號）：提示不是電子發票，不記錄', async () => {
    vi.spyOn(qrScanner, 'decodeQRFromImage').mockResolvedValue('https://line.me/R/ti/p/ab12345678');
    const onScanSuccess = vi.fn(() => null);
    render(<QrScannerModal isOpen onClose={() => {}} onScanSuccess={onScanSuccess} hasApiKey={false} />);
    const input = document.querySelector('input[type=file]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['x'], 'qr.png', { type: 'image/png' })] } });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('這不是電子發票的 QR Code'));
    expect(onScanSuccess).not.toHaveBeenCalled();
  });

  test('相機權限回應前就關閉視窗：晚到的相機畫面會立刻關掉', async () => {
    const stop = vi.fn();
    let allow: (stream: unknown) => void = () => {};
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), {
      mediaDevices: { getUserMedia: () => new Promise(resolve => { allow = resolve; }) },
    }));
    const props = { onClose: () => {}, onScanSuccess: () => null, hasApiKey: false };
    const { rerender } = render(<QrScannerModal isOpen {...props} />);
    rerender(<QrScannerModal isOpen={false} {...props} />);
    await act(async () => allow({ getTracks: () => [{ stop }], getVideoTracks: () => [] }));
    expect(stop).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  test('鍵盤操作：焦點移進視窗並在裡面循環，Esc 關閉後焦點回到原本的按鈕', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const onClose = vi.fn();
    const props = { onClose, onScanSuccess: () => null, hasApiKey: false };
    const { rerender } = render(<QrScannerModal isOpen {...props} />);
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    expect(document.body.style.overflow).toBe('hidden');
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(screen.getByRole('button', { name: '取消' })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(screen.getByRole('button', { name: '關閉掃描視窗' })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    rerender(<QrScannerModal isOpen={false} {...props} />);
    expect(opener).toHaveFocus();
    expect(document.body.style.overflow).toBe('');
    opener.remove();
  });

  test('讀取照片途中關閉視窗：不記錄結果', async () => {
    let finish: (text: string) => void = () => {};
    vi.spyOn(qrScanner, 'decodeQRFromImage').mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const onScanSuccess = vi.fn(() => null);
    const props = { onClose: () => {}, onScanSuccess, hasApiKey: false };
    const { rerender } = render(<QrScannerModal isOpen {...props} />);
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File(['x'], 'qr.png', { type: 'image/png' })] } });
    rerender(<QrScannerModal isOpen={false} {...props} />);
    await act(async () => finish('AB12345678'));
    expect(onScanSuccess).not.toHaveBeenCalled();
  });
});
