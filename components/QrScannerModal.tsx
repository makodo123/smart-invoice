import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { parseTaiwanInvoiceQR, decodeQRFromImage, NOT_INVOICE_QR_HINT } from '../utils/qrScanner';
import { CheckResult, InvoiceData } from '../types';
import { resultLabel, shortResultLabel } from '../utils/checkLogic';
import { UnreadableImageError } from '../utils/imageUtils';
import { readLocal, writeLocal } from '../utils/localStore';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  /** 回傳對獎結果，連續掃描時顯示在清單中 */
  onScanSuccess: (data: InvoiceData) => CheckResult | null;
  hasApiKey: boolean;
  /** AI 辨識；失敗時回傳錯誤訊息，成功回傳 null。辨識途中視窗被關閉時 isCancelled() 為 true，不記錄結果 */
  onFallbackToAi?: (file: File, isCancelled: () => boolean) => Promise<string | null>;
}

type Hint = { text: string; tone: 'normal' | 'warn' };

const DEFAULT_HINT: Hint = { text: '請對準電子發票「左側」QR Code', tone: 'normal' };
// 每秒最多解碼約 7 次，避免低階手機卡頓發燙
const DECODE_INTERVAL_MS = 140;
/**
 * 輪流解碼的區域。中央方形對應取景框，運算量也比整張畫面小；
 * 較小的方形與左半邊是為了左右兩個 QR Code 同時入鏡的情況（一次解碼只找得到一個，常常兩個都讀不到）；
 * 整個畫面則避免 QR Code 不在取景框內就永遠掃不到。
 */
const LIVE_AREAS = ['center', 'smallCenter', 'center', 'leftHalf', 'smallCenter', 'full'] as const;

const liveAreaRect = (area: typeof LIVE_AREAS[number], width: number, height: number) => {
  if (area === 'full') return { x: 0, y: 0, w: width, h: height };
  if (area === 'leftHalf') return { x: 0, y: 0, w: Math.round(width / 2), h: height };
  const side = Math.round(Math.min(width, height) * (area === 'center' ? 0.75 : 0.5));
  return { x: Math.round((width - side) / 2), y: Math.round((height - side) / 2), w: side, h: side };
};

const cameraErrorMessage = (error: unknown): string => {
  const alternative = '或使用「從相簿/檔案選擇」上傳發票照片。';
  switch ((error as { name?: string })?.name) {
    case 'NotFoundError': return `這台裝置找不到相機。請改用手機掃描，${alternative}`;
    case 'NotReadableError': return `無法存取相機，可能正被其他程式使用。請關閉其他使用相機的程式後再試，${alternative}`;
    default: return `無法存取相機，請確認已允許瀏覽器使用相機，${alternative}`;
  }
};
// 連續掃描時，同一張發票在這段時間內不重複處理
const DUPLICATE_COOLDOWN_MS = 3000;

const CONTINUOUS_KEY = 'qr_continuous_mode';

const readContinuousPreference = () => readLocal(CONTINUOUS_KEY) === 'true';

export const QrScannerModal: React.FC<Props> = ({
  isOpen,
  onClose,
  onScanSuccess,
  hasApiKey,
  onFallbackToAi
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animationFrameId = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastDecodeAt = useRef(0);
  const decodeCount = useRef(0);
  const lastScan = useRef<{ number: string; at: number } | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  // 每次啟動或停止相機就加 1：相機權限還沒回應前視窗就關閉時，用來辨認並關掉晚到的相機畫面
  const cameraRequest = useRef(0);
  // 每次開關視窗就加 1：讀取照片途中關閉視窗時，不再記錄結果
  const openSession = useRef(0);

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [hint, setHint] = useState<Hint>(DEFAULT_HINT);
  const [isProcessingFile, setIsProcessingFile] = useState<boolean>(false);
  const [continuous, setContinuous] = useState<boolean>(readContinuousPreference);
  const [scannedList, setScannedList] = useState<{ data: InvoiceData; result: CheckResult | null }[]>([]);

  // tick 由 requestAnimationFrame 呼叫，透過 ref 讀到最新的設定與 callback
  const continuousRef = useRef(continuous);
  continuousRef.current = continuous;
  const onScanSuccessRef = useRef(onScanSuccess);
  onScanSuccessRef.current = onScanSuccess;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const scannedListRef = useRef(scannedList);
  scannedListRef.current = scannedList;

  const playBeep = (frequency = 880) => {
    try {
      const AudioContextClass = window.AudioContext || (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextClass) return;
      const audioCtx = new AudioContextClass();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(frequency, audioCtx.currentTime);
      gain.gain.setValueAtTime(0.15, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.12);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.12);
      osc.onended = () => audioCtx.close();
    } catch {}
  };

  const stopCamera = () => {
    cameraRequest.current += 1;
    if (animationFrameId.current) {
      cancelAnimationFrame(animationFrameId.current);
      animationFrameId.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  const startCamera = async () => {
    stopCamera();
    const request = cameraRequest.current;
    setCameraError(null);
    setHint(DEFAULT_HINT);

    try {
      const constraints: MediaStreamConstraints = {
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (request !== cameraRequest.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      // 使用中被拔除或被系統收回
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (streamRef.current !== stream) return;
        stopCamera();
        setCameraError('相機已中斷，請按「重新啟動相機」再試一次。');
      });

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.setAttribute('playsinline', 'true');
        await videoRef.current.play();
        if (request !== cameraRequest.current) return;
        animationFrameId.current = requestAnimationFrame(tick);
      }
    } catch (err) {
      if (request !== cameraRequest.current) return;
      console.warn('Camera access failed:', err);
      stopCamera();
      setCameraError(cameraErrorMessage(err));
    }
  };

  /** 處理一張成功解析的發票；回傳 true 表示掃描結束（非連續模式） */
  const handleInvoice = (data: InvoiceData): boolean => {
    const key = data.fullNumber || data.invoiceNumber;
    const now = Date.now();

    if (continuousRef.current) {
      if (lastScan.current && lastScan.current.number === key && now - lastScan.current.at < DUPLICATE_COOLDOWN_MS) {
        return false;
      }
      lastScan.current = { number: key, at: now };
      if (scannedListRef.current.some(item => (item.data.fullNumber || item.data.invoiceNumber) === key)) {
        setHint({ text: `${key} 已經掃描過了，請換下一張`, tone: 'warn' });
        return false;
      }
    }

    const result = onScanSuccessRef.current(data);
    if (navigator.vibrate) navigator.vibrate(result?.isMatch ? [80, 60, 80] : 80);
    playBeep(result?.isMatch ? 1320 : 880);

    if (!continuousRef.current) {
      stopCamera();
      onClose();
      return true;
    }

    setScannedList(list => [{ data, result }, ...list]);
    setHint({ text: `${key}：${result ? resultLabel(result) : '已記錄'}，請掃描下一張`, tone: result?.isMatch ? 'warn' : 'normal' });
    return false;
  };

  const tick = (time: number) => {
    animationFrameId.current = null;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !streamRef.current) return;

    if (time - lastDecodeAt.current >= DECODE_INTERVAL_MS && video.readyState === video.HAVE_ENOUGH_DATA) {
      lastDecodeAt.current = time;
      decodeCount.current += 1;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });

      if (ctx && video.videoWidth > 0) {
        const { x, y, w, h } = liveAreaRect(LIVE_AREAS[decodeCount.current % LIVE_AREAS.length], video.videoWidth, video.videoHeight);
        canvas.width = w;
        canvas.height = h;
        ctx.drawImage(video, x, y, w, h, 0, 0, w, h);

        const imageData = ctx.getImageData(0, 0, w, h);
        const code = jsQR(imageData.data, imageData.width, imageData.height, {
          inversionAttempts: 'dontInvert'
        });

        if (code && code.data) {
          const parsed = parseTaiwanInvoiceQR(code.data);
          if (parsed?.isRightSide) {
            setHint({ text: '⚠️ 這是右側的明細 QR Code，請對準「左側」QR Code', tone: 'warn' });
          } else if (parsed?.data && parsed.data.invoiceNumber) {
            if (handleInvoice(parsed.data)) return;
          } else if (!parsed) {
            // 同一句提示不重複設定，避免每次解碼都重新繪製畫面
            setHint(prev => (prev.text === NOT_INVOICE_QR_HINT ? prev : { text: NOT_INVOICE_QR_HINT, tone: 'warn' }));
          }
        }
      }
    }

    animationFrameId.current = requestAnimationFrame(tick);
  };

  useEffect(() => {
    openSession.current += 1;
    if (isOpen) {
      setScannedList([]);
      setIsProcessingFile(false);
      lastScan.current = null;
      startCamera();
    } else {
      stopCamera();
    }
    return () => {
      openSession.current += 1;
      stopCamera();
    };
  }, [isOpen]);

  // 鍵盤與報讀軟體：開啟時焦點移進視窗、Tab 只在視窗內循環、Esc 關閉，關閉後焦點回到原本的按鈕；背景不捲動
  useEffect(() => {
    if (!isOpen) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const items = [...dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([type="file"])')];
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const outside = !dialogRef.current.contains(active) || active === dialogRef.current;
      if (event.shiftKey ? outside || active === first : outside || active === last) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, [isOpen]);

  const toggleContinuous = () => {
    const next = !continuous;
    setContinuous(next);
    writeLocal(CONTINUOUS_KEY, String(next));
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const session = openSession.current;
    const isCancelled = () => session !== openSession.current;

    setIsProcessingFile(true);
    setHint({ text: '正在讀取照片中的 QR Code…', tone: 'normal' });

    try {
      const qrText = await decodeQRFromImage(file);
      if (isCancelled()) return;
      if (qrText) {
        const parsed = parseTaiwanInvoiceQR(qrText);
        if (parsed?.data && parsed.data.invoiceNumber) {
          handleInvoice(parsed.data);
          return;
        } else if (parsed?.isRightSide) {
          setHint({ text: '照片中只讀到「右側」的明細 QR Code，請改拍「左側」QR Code。', tone: 'warn' });
          return;
        } else if (!parsed && !hasApiKey) {
          setHint({ text: NOT_INVOICE_QR_HINT, tone: 'warn' });
          return;
        }
      }

      // 未找到 QR Code
      if (hasApiKey && onFallbackToAi) {
        setHint({ text: '找不到 QR Code，正在用 Gemini AI 辨識圖片…', tone: 'normal' });
        const error = await onFallbackToAi(file, isCancelled);
        if (isCancelled()) return;
        if (error) {
          setHint({ text: error, tone: 'warn' });
        } else {
          stopCamera();
          onClose();
        }
      } else {
        setHint({ text: '照片中找不到電子發票 QR Code。請靠近「左側」QR Code 重拍，或關閉視窗直接輸入號碼。', tone: 'warn' });
      }
    } catch (err) {
      console.error(err);
      if (!isCancelled()) {
        setHint({ text: err instanceof UnreadableImageError ? err.message : '讀取照片失敗，請再試一次。', tone: 'warn' });
      }
    } finally {
      if (!isCancelled()) setIsProcessingFile(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  if (!isOpen) return null;

  const winCount = scannedList.filter(item => item.result?.isMatch).length;

  return (
    <div ref={dialogRef} tabIndex={-1} className="outline-none fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-fade-in" role="dialog" aria-modal="true" aria-label="掃描電子發票 QR Code">
      <div className="bg-gray-900 w-full max-w-md landscape-phone:max-w-3xl max-h-full rounded-2xl overflow-hidden shadow-2xl border border-gray-800 flex flex-col relative">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 landscape-phone:py-2 border-b border-gray-800 text-white">
          <div className="flex items-center space-x-2">
            <span className={`w-2.5 h-2.5 rounded-full ${cameraError ? 'bg-gray-500' : 'bg-green-500 animate-pulse'}`} aria-hidden="true"></span>
            <h2 className="font-bold text-lg">掃描電子發票 QR Code</h2>
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-white p-1.5 rounded-lg hover:bg-gray-800 transition-colors"
            aria-label="關閉掃描視窗"
          >
            <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
          </button>
        </div>

        <div className="flex flex-col landscape-phone:flex-row min-h-0">
          {/* Viewfinder area */}
          <div className="relative aspect-[4/3] landscape-phone:aspect-auto landscape-phone:w-1/2 bg-black overflow-hidden flex items-center justify-center shrink-0">
            <video
              ref={videoRef}
              className="w-full h-full object-cover landscape-phone:absolute landscape-phone:inset-0"
              autoPlay
              muted
              playsInline
            />
            <canvas ref={canvasRef} className="hidden" />

            {/* 掃描框；相機打不開時不顯示，避免和錯誤說明疊在一起 */}
            {!cameraError && (
              <div data-scan-frame className="absolute inset-0 pointer-events-none flex items-center justify-center">
                <div className="w-56 h-56 landscape-phone:w-44 landscape-phone:h-44 border-2 border-indigo-400/80 rounded-2xl relative shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]">
                  {/* Corner accents */}
                  <div className="absolute -top-1 -left-1 w-6 h-6 border-t-4 border-l-4 border-indigo-500 rounded-tl-lg"></div>
                  <div className="absolute -top-1 -right-1 w-6 h-6 border-t-4 border-r-4 border-indigo-500 rounded-tr-lg"></div>
                  <div className="absolute -bottom-1 -left-1 w-6 h-6 border-b-4 border-l-4 border-indigo-500 rounded-bl-lg"></div>
                  <div className="absolute -bottom-1 -right-1 w-6 h-6 border-b-4 border-r-4 border-indigo-500 rounded-br-lg"></div>
                  {/* Scanning laser beam animation */}
                  <div className="w-full h-0.5 bg-gradient-to-r from-transparent via-indigo-400 to-transparent shadow-[0_0_8px_rgba(99,102,241,0.8)] absolute top-0 animate-[scan_2s_ease-in-out_infinite]"></div>
                </div>
              </div>
            )}

            {/* Camera Error Message */}
            {cameraError && (
              <div className="absolute inset-0 bg-gray-900/90 flex flex-col items-center justify-center p-6 text-center text-gray-300 z-10">
                <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-yellow-500 mb-3"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/><line x1="2" y1="2" x2="22" y2="22"/></svg>
                <p className="text-sm leading-relaxed mb-4">{cameraError}</p>
                <button
                  onClick={startCamera}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg transition-colors"
                >
                  重新啟動相機
                </button>
              </div>
            )}
          </div>

          {/* Footer info & Actions */}
          <div className="p-4 bg-gray-950 flex flex-col gap-3 overflow-y-auto landscape-phone:w-1/2">
            <div className={`text-center text-sm font-medium ${hint.tone === 'warn' ? 'text-amber-300' : 'text-indigo-300'}`} role="status" aria-live="polite">
              {hint.text}
            </div>

            <label className="flex items-center justify-center gap-2 text-sm text-gray-300 cursor-pointer select-none">
              <input type="checkbox" checked={continuous} onChange={toggleContinuous} className="w-4 h-4 accent-indigo-500" />
              連續掃描（掃完一張不關閉，適合一次對一疊發票）
            </label>

            {continuous && scannedList.length > 0 && (
              <div className="bg-gray-900 rounded-xl border border-gray-800 p-3">
                <div className="text-xs text-gray-400 mb-2">
                  本次已掃描 {scannedList.length} 張{winCount > 0 ? `，其中 ${winCount} 張中獎／疑似中獎` : ''}
                </div>
                <ul className="space-y-1 max-h-32 overflow-y-auto custom-scrollbar">
                  {scannedList.map(item => (
                    <li key={item.data.fullNumber || item.data.invoiceNumber} className="flex justify-between text-sm">
                      <span className="font-mono text-gray-200">{item.data.fullNumber || item.data.invoiceNumber}</span>
                      <span className={item.result?.isMatch ? 'text-amber-300 font-bold' : 'text-gray-400'}>
                        {item.result ? shortResultLabel(item.result) : '—'}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex items-center gap-3 pt-1">
              <input
                type="file"
                accept="image/*"
                className="hidden"
                ref={fileInputRef}
                onChange={handleFileSelect}
              />
              <button
                type="button"
                disabled={isProcessingFile}
                onClick={() => fileInputRef.current?.click()}
                className="flex-1 py-3 px-4 bg-gray-800 hover:bg-gray-700 text-gray-200 text-sm font-semibold rounded-xl flex items-center justify-center gap-2 transition-colors border border-gray-700 active:scale-95"
              >
                <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
                <span>{isProcessingFile ? '讀取照片中…' : '從相簿/檔案選擇'}</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="py-3 px-5 bg-gray-800/80 hover:bg-gray-700 text-gray-400 text-sm font-semibold rounded-xl transition-colors"
              >
                {continuous && scannedList.length > 0 ? '完成' : '取消'}
              </button>
            </div>

            <div className="text-center text-xs text-gray-400 mt-1">
              提示：電子發票有左右兩個 QR Code，掃描「左側」那個就會自動對獎
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
