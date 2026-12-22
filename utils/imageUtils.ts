/** 瀏覽器無法開啟這個檔案（不是圖片、檔案損壞，或不支援的格式，例如部分瀏覽器的 HEIC） */
export class UnreadableImageError extends Error {
  constructor() {
    super('無法讀取這張圖片，請改用 JPG 或 PNG 照片，或直接輸入號碼。');
    this.name = 'UnreadableImageError';
  }
}

/** 從檔案載入圖片；無法開啟時丟出 UnreadableImageError */
export const loadImage = async (file: File): Promise<HTMLImageElement> => {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new UnreadableImageError());
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
};

/** 長邊縮到 maxSize 以內的尺寸（不放大） */
export const fitWithin = (width: number, height: number, maxSize: number): { width: number; height: number } => {
  const scale = Math.min(1, maxSize / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
};

/** 壓縮圖片（寬度最多 maxWidth、高度最多其 4 倍，長條收據才不會縮到看不清楚），回傳 JPEG 的 base64 */
export const compressImage = async (file: File, maxWidth = 1024, quality = 0.7): Promise<string> => {
  const img = await loadImage(file);
  const scale = Math.min(1, maxWidth / img.width, (maxWidth * 4) / img.height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');
  // JPEG 沒有透明色，透明背景的 PNG 要先鋪白底，否則會變成黑色
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality).split(',')[1];
};
