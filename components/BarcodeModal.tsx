import React, { useEffect, useState } from 'react';
import { code39Bars, normalizeMobileBarcode, readMobileBarcode, removeMobileBarcode, saveMobileBarcode } from '../utils/mobileBarcode';
import { useDialog } from '../utils/useDialog';

const BAR_HEIGHT = 100;

/** 一定是白底黑線；深色模式也不反白，掃描器才讀得到 */
const Barcode: React.FC<{ code: string }> = ({ code }) => {
  const { bars, width } = code39Bars(code);
  return (
    <div className="bg-[#fff] text-[#000] rounded-xl border border-gray-200 py-5 text-center">
      <svg role="img" aria-label={`手機條碼 ${code}`} viewBox={`0 0 ${width} ${BAR_HEIGHT}`} preserveAspectRatio="none" shapeRendering="crispEdges" className="block w-full h-28 landscape-phone:h-20">
        <path fill="#000" d={bars.map(bar => `M${bar.x} 0h${bar.width}v${BAR_HEIGHT}h-${bar.width}z`).join('')} />
      </svg>
      <p className="mt-3 text-2xl font-mono font-bold tracking-widest">{code}</p>
    </div>
  );
};

/** 顯示條碼時不讓螢幕自動變暗或關閉；不支援的瀏覽器照常顯示 */
const useKeepScreenOn = (enabled: boolean) => {
  useEffect(() => {
    if (!enabled || !('wakeLock' in navigator)) return;
    let released = false;
    let lock: WakeLockSentinel | null = null;
    navigator.wakeLock.request('screen').then(
      (sentinel) => {
        if (released) void sentinel.release();
        else lock = sentinel;
      },
      () => {}, // 省電模式等情況會拒絕
    );
    return () => {
      released = true;
      void lock?.release();
    };
  }, [enabled]);
};

const Content: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [code, setCode] = useState(readMobileBarcode);
  const [isEditing, setIsEditing] = useState(!code);
  const [input, setInput] = useState(code ?? '');
  const [message, setMessage] = useState<string | null>(null);
  useKeepScreenOn(!isEditing);

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    const next = normalizeMobileBarcode(input);
    if (!next) {
      setMessage('格式不對：手機條碼是「/」加 7 個字，只有英文、數字和 + - .，例如 /ABC1234。');
      return;
    }
    setMessage(saveMobileBarcode(next) ? null : '這個瀏覽器不讓網站儲存資料，關閉網頁後要重新輸入。');
    setCode(next);
    setInput(next);
    setIsEditing(false);
  };

  const remove = () => {
    removeMobileBarcode();
    setCode(null);
    setInput('');
    setMessage(null);
  };

  const cancel = () => {
    setInput(code ?? '');
    setMessage(null);
    if (code) setIsEditing(false);
    else onClose();
  };

  const secondary = 'px-4 py-2.5 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 font-medium';
  const note = message && <p role="alert" className="text-sm rounded-lg px-3 py-2 text-amber-800 bg-amber-50">{message}</p>;

  if (code && !isEditing) {
    return (
      <div className="space-y-4">
        <Barcode code={code} />
        {note}
        <p className="text-sm text-gray-600">結帳時給店員掃描，發票就會存進載具。掃不到時，請把螢幕調亮，或把手機轉成橫的讓條碼變大。</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onClose} className="flex-1 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold">關閉</button>
          <button type="button" onClick={() => setIsEditing(true)} className={secondary}>修改</button>
        </div>
      </div>
    );
  }
  return (
    <form onSubmit={save} className="space-y-3">
      <label htmlFor="mobile-barcode" className="block text-sm text-gray-600">
        輸入一次，之後結帳打開就能掃，沒有網路也能用。手機條碼是「/」加 7 個字，可在「統一發票兌獎」App 或財政部電子發票平台查到。
      </label>
      <input
        id="mobile-barcode"
        type="text"
        value={input}
        onChange={(e) => { setInput(e.target.value); setMessage(null); }}
        placeholder="/ABC1234"
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        maxLength={20}
        className="w-full p-3 border-2 border-indigo-100 rounded-xl text-xl font-mono tracking-widest uppercase text-gray-800 placeholder:text-gray-500 focus:border-indigo-500 outline-none"
      />
      {note}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="flex-1 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold">儲存並顯示條碼</button>
        <button type="button" onClick={cancel} className={secondary}>取消</button>
      </div>
      {code && <button type="button" onClick={remove} className="py-2 text-sm text-gray-600 underline hover:text-red-700">移除條碼</button>}
      <p className="text-sm text-gray-500">條碼只存在這個瀏覽器，不會傳送出去，也不會放進備份檔。</p>
    </form>
  );
};

/** 手機條碼（共通性載具）：結帳時給店員掃描 */
const BarcodeModal: React.FC<{ isOpen: boolean; onClose: () => void }> = ({ isOpen, onClose }) => {
  const dialogRef = useDialog(isOpen, onClose);
  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/80" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="barcode-title" tabIndex={-1} className="w-full max-w-lg landscape-phone:max-w-2xl max-h-full overflow-y-auto bg-white rounded-2xl shadow-lg p-5 max-[359px]:p-3 outline-none">
        <div className="flex items-center justify-between mb-3">
          <h2 id="barcode-title" className="text-xl font-bold text-gray-800">手機條碼</h2>
          <button type="button" onClick={onClose} aria-label="關閉視窗" className="w-10 h-10 -mr-2 rounded-full text-gray-600 hover:bg-gray-100">✕</button>
        </div>
        <Content onClose={onClose} />
      </div>
    </div>
  );
};

export default BarcodeModal;
