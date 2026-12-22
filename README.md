# 統一發票智慧對獎

> 用手機拍發票、輸入號碼，或在設定 Gmail 授權後掃描電子發票，對照財政部開獎資料。

網站：<https://makodo123.github.io/smart-invoice/>

---

## 為什麼做這個

每兩個月對一次發票，既麻煩又容易漏掉。手動查獎號要開好幾個頁面，電子發票寄到 Gmail 更是淹沒在收件匣裡。這個工具整合三種對獎方式，讓對發票變成不到 30 秒的事。

---

## 功能

- **獎號更新** — 優先讀取財政部官方 RSS 快照（GitHub Actions 每天同步一次，開獎日 14:10～22:10 每小時再同步，見 `.github/workflows/update-invoice-feed.yml`），並支援切換期別（只列出還能領獎的期別）；同時向多個來源取得獎號，採用期別最新的一份（網站附帶的快照只在重新部署時更新，開獎後可能較舊）；來源無法連線時使用快取或內建備援資料
- **手動輸入對獎** — 輸入發票末三碼或完整號碼，比對選取的期別與前一期；新一期開獎後自動切到最新一期；只輸入部分號碼時會提示「至少 X 獎，請核對完整號碼」；「連續對獎」預設開啟：輸入末 3 碼就對獎並記錄，沒中直接打下一張；末 3 碼對中時再輸入完整 8 碼確認獎項（也可先略過）；畫面顯示下一期開獎日，已過領獎期限的期別與中獎紀錄會標示出來
- **中獎後的領獎說明** — 顯示預估實拿金額（扣 20% 所得稅、0.4% 印花稅）、應備文件、領獎期間，並連到財政部說明
- **歷史紀錄自動重新對獎** — 對獎時尚未開獎的期別，開獎後再開啟網頁會自動補對獎，有新結果時提示
- **QR Code / 相機辨識** — 支援電子發票 QR Code 即時相機取景與圖片掃描（毫秒級對獎、免 API 即可用）；掃到會員、LINE、優惠券等其他 QR Code 時提示不是電子發票，不會記錄；依發票日期自動選擇對獎期別，支援連續掃描一疊發票；照片同時拍到左右兩個 QR Code 時，會分區尋找左側那個；若有設定 Gemini API 亦支援實體發票 AI 圖片辨識備援
- **Gmail 自動對獎** — 授權後掃描收件匣中的電子發票，批次比對結果一次顯示。信中有標示「發票號碼」時只採用標示的號碼，不會把訂單編號等「英文＋8 碼數字」當成發票；沒有標示時（例如 Google Payments 只在附件檔名寫號碼）才採用所有字軌號碼。掃描範圍是期別第一天到最後一天再多 2 天（月底開立、隔天才寄到的發票不會漏掉），畫面上的收信日期就是實際範圍；信中有發票日期時依發票日期對獎，屬於尚未開獎期別的發票會標示所屬期別與開獎日（例如「屬於 115年 11~12月，1/25 開獎」）。授權被取消、登入視窗被擋、沒有勾選讀取郵件的權限，或 Google 登入元件無法載入（網路或擋廣告外掛）時，都會說明原因與下一步；掃描途中可停止，已找到的中獎發票會保留。只比對特別獎到六獎，不含「雲端發票專屬獎」
- **歷史紀錄** — 可只看中獎、刪除單筆（掃描的發票會一併從匯出清單移除）；最多保留 300 筆，超過時先刪最舊的未中獎紀錄；尚未開獎的發票顯示「待 1/25 開獎」；匯出掃描過的發票（CSV，已防止 Excel 公式注入）
- **加到主畫面、離線使用** — 提供 Web App Manifest 與 Service Worker（`public/sw.js`），手機可加到主畫面；離線時仍可開啟網站，用上次下載的獎號輸入號碼或掃描 QR Code 對獎（Gmail 與 AI 辨識需要網路）

---

## 技術架構

| 分類 | 技術 |
|------|------|
| 前端框架 | React 19 + TypeScript |
| 建置工具 | Vite 8 |
| 樣式 | Tailwind CSS（建置時產生，不使用 CDN） |
| AI 圖片辨識 | Gemini Vision API |
| 獎號資料 | 財政部電子發票整合服務平台（官方 RSS）|
| Gmail 整合 | Google OAuth 2.0 + Gmail API |
| 測試 | Vitest + Testing Library + jsdom |

---

## 本機執行

**前置需求**：Node.js 24（與 CI 相同；22 版需 22.22.2 以上）。手動輸入與 QR Code 對獎不需要 Gemini API Key；AI 圖片辨識需要設定金鑰。

```bash
git clone https://github.com/makodo123/smart-invoice.git
cd smart-invoice
npm install
```

建立 `.env.local`：

```
GEMINI_API_KEY=你的金鑰
VITE_GOOGLE_CLIENT_ID=你的GoogleOAuth網頁用戶端ID
```

```bash
npm run dev
```

開啟 <http://localhost:3000/smart-invoice/>。開發伺服器只接受本機連線（開發模式的程式含有你的 Gemini 金鑰）；要讓同一個 Wi-Fi 的手機連進來測試時，改用 `npm run dev -- --host`。

> **Gemini 金鑰安全性**：打包進前端的金鑰任何人都能從網頁原始碼取得，所以 `npm run build` 預設**不會**把 `GEMINI_API_KEY` 打包進去（`npm run dev` 仍會使用）。正式版的使用者可以在「快速對獎」區塊自行輸入自己的金鑰（只存在該瀏覽器）。若已在 Google Cloud 限制金鑰可用的網域，仍想打包進去，請設定 `GEMINI_EMBED_KEY=true`。

### Gmail 自動對獎設定

1. 在 Google Cloud 專案啟用 Gmail API，並建立「網頁應用程式」OAuth Client ID。
2. 在 Authorized JavaScript origins 加入正式網址 `https://makodo123.github.io`，開發時再加入 `http://localhost:3000` 與 `http://127.0.0.1:3000`。
3. 正式版的 Client ID 已寫在 `.env.production`（`npm run build` 會自動讀取）。本機開發請在 `.env.local` 設定 `VITE_GOOGLE_CLIENT_ID`，並重啟開發伺服器。

Client ID 是公開資訊，可以提交進 repo；保護它的是上面的 Authorized JavaScript origins。本專案在瀏覽器內取得權杖，不使用也不需要 Client Secret。

「開發者設定」（手動輸入 Client ID、`redirect_uri_mismatch` 排除說明）只在本機開發（`npm run dev`）或沒有設定 Client ID 的版本顯示；正式版已內建 Client ID，一般使用者看不到。

`gmail.readonly` 屬於 Google 的受限範圍：OAuth 同意畫面為「測試中」時，只有加入「測試使用者」的帳號（上限 100 個）可以登入；要開放給所有人需通過 Google 審核。

Gmail 掃描只會在使用者按下授權與掃描後執行，使用 `gmail.readonly` 權限；存取權杖不會寫入磁碟。

### 安全性

- **內容安全政策（CSP）**：正式版頁面帶有 `Content-Security-Policy`（設定在 `csp.ts`，由 `vite.config.ts` 只在 `npm run build` 時加入；開發模式需要內嵌程式所以不套用）。只允許載入自己的程式與 Google 登入元件，資料只能送到獎號來源、Gmail、Google 登入與 Gemini；新增外部服務時要一併更新 `csp.ts`。
- **PDF 與信件解析**：pdf.js 6 起不使用 `eval`，PDF 內容不會觸發動態產生的程式碼；信件文字先合併連續空白再比對，避免惡意信件讓網頁卡住。
- **GitHub Actions**：外部 actions 以 commit 編號固定版本；`.github/dependabot.yml` 每月開 PR 更新 actions 與 npm 套件。
- **金鑰**：正式版不打包 Gemini 金鑰；Google OAuth Client ID 是公開資訊，不使用 Client Secret。

### 測試

```bash
npm test
```

`tests/ui/` 是畫面測試（Vitest + Testing Library + jsdom），模擬使用者輸入號碼、點按鈕、切換期別，檢查畫面上的對獎結果、領獎說明、歷史紀錄、Gmail 與 QR 掃描視窗的文字與狀態；測試固定今天的日期，領獎期限的判斷不會隨時間改變。

推上 `main` 或開 PR 時，GitHub Actions（`.github/workflows/ci.yml`）會自動執行型別檢查、`npm test` 與正式版打包，失敗時會收到 GitHub 通知。

`tests/checkLogic.test.ts` 以 6 期財政部真實開獎號碼（`tests/fixtures/` 的固定快照）測試對獎邏輯，將 `checkInvoice` 的結果與依官方給獎規則獨立實作的比對函式核對，共 24,132 組：

| 項目 | 組數 |
|---|---|
| 特別獎、特獎完整 8 碼 | 12 |
| 頭獎～六獎邊界（與頭獎末 k 碼相同、第 k+1 碼不同） | 108 |
| 只和特別獎／特獎末 7 碼相同（應不得獎） | 12 |
| 末三碼 000–999 窮舉 | 6,000 |
| 隨機 8 碼號碼交叉比對（固定亂數種子） | 18,000 |

`tests/usability.test.ts` 測試使用情境：部分號碼「至少 X 獎」提示、依發票日期選擇期別、期別交界、尚未開獎期別的標示、Gmail 掃描的收信日期範圍、領獎期限、QR Code 與 Gmail 日期解析、AI 辨識號碼的整理、CSV 匯出，歷史紀錄不被覆蓋，以及新一期開獎後自動重新對獎歷史紀錄。

`tests/qrPhoto.test.ts` 測試照片中左右兩個 QR Code 同時入鏡時讀得出左側的發票；`tests/robustness.test.ts` 測試異常情況：瀏覽器儲存空間不足或資料損壞、獎號來源停住、惡意信件內容、AI 辨識錯誤說明。

`tests/gmailLogin.test.ts` 以模擬的 Google 登入元件測試授權流程：登入元件沒有載入、授權成功、沒有勾選讀取郵件的權限、按取消或關閉視窗、登入視窗被擋，以及 Gmail 回應權限不足（403）。

---

## 資料來源

發票獎號資料來自[財政部電子發票整合服務平台](https://www.einvoice.nat.gov.tw/)的[官方 RSS](https://invoice.etax.nat.gov.tw/invoice.xml)。排程每天擷取官方 RSS，寫入 `public/invoice.xml`；網站優先讀取 GitHub 上的快照，無法取得時才使用本機快照、快取或內建備援資料。備援資料可能不是最新期別，對獎結果請以財政部公告為準。圖片辨識由 Google Gemini 提供。

---

## License

MIT
