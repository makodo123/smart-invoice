/** 讓使用者把產生的內容存成檔案；檔名用英文，部分環境會把中文檔名換成「download」 */
export const saveFile = async (fileName: string, content: string, type: string): Promise<void> => {
  const file = new File([content], fileName, { type });

  // iPhone 從主畫面開啟時，下載連結可能沒有反應，改用系統的分享選單（可存到「檔案」）
  const nav = navigator as Navigator & { standalone?: boolean };
  if (nav.standalone && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file] });
      return;
    } catch (error) {
      if ((error as { name?: string })?.name === 'AbortError') return; // 使用者關閉分享選單
      console.warn('Unable to share the file, downloading instead', error);
    }
  }

  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', fileName);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // 部分瀏覽器在 click 之後才開始下載，稍後再釋放
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

/** 檔名用使用者當地的日期（toISOString 是 UTC，台灣早上 8 點前會變成前一天） */
export const fileDate = (now: Date = new Date()): string =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
