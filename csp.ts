/**
 * 正式版的內容安全政策（Content Security Policy）：只允許從下列網站載入程式、樣式與送出資料。
 * 就算以後某個套件被植入惡意程式，也較難把資料（Gmail 內容、獎號紀錄、金鑰）傳到其他網站。
 * GitHub Pages 不能設定回應標頭，所以用 <meta> 放在頁面裡；開發模式（npm run dev）需要內嵌程式，不套用。
 */
export const CSP_DIRECTIVES: Record<string, string[]> = {
  'default-src': ["'self'"],
  // Google 登入元件
  'script-src': ["'self'", 'https://accounts.google.com/gsi/client'],
  // Tailwind 打包的 CSS、Google 字型與登入元件的樣式；React 與 Google 登入會設定元素的 style
  'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://accounts.google.com/gsi/style'],
  'font-src': ["'self'", 'https://fonts.gstatic.com'],
  // 上傳照片辨識 QR Code 時用 data: / blob: 網址讀取圖片
  'img-src': ["'self'", 'data:', 'blob:'],
  'media-src': ["'self'", 'blob:'],
  'connect-src': [
    "'self'",
    'https://raw.githubusercontent.com', // 獎號（GitHub 上的官方 RSS 快照）
    'https://invoice.etax.nat.gov.tw', // 獎號（財政部官方 RSS）
    'https://gmail.googleapis.com', // Gmail 自動對獎
    'https://accounts.google.com/gsi/', // Google 登入
    'https://oauth2.googleapis.com', // 中斷 Gmail 連線（撤銷授權）
    'https://generativelanguage.googleapis.com', // Gemini AI 圖片辨識
  ],
  // PDF 讀取在背景執行緒（worker）進行
  'worker-src': ["'self'", 'blob:'],
  'frame-src': ['https://accounts.google.com/gsi/'],
  'manifest-src': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
};

export const buildCsp = (directives = CSP_DIRECTIVES): string =>
  Object.entries(directives).map(([name, values]) => `${name} ${values.join(' ')}`).join('; ');
