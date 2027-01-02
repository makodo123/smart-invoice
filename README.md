# 統一發票智慧對獎

> 輸入號碼、掃描電子發票 QR Code，或授權讀取 Gmail 的電子發票通知信，自動和財政部開獎號碼比對。支援一般獎項與雲端發票專屬獎，提醒開獎與領獎期限，告訴你去哪裡領獎；也能顯示手機條碼，並可安裝到手機桌面離線使用。

網站：<https://makodo123.github.io/smart-invoice/>（免註冊，可以安裝到手機桌面）

| 對獎 | 獎號 | 紀錄 |
|:---:|:---:|:---:|
| <img src="public/screenshot-check.png" width="240" alt="對獎分頁：輸入末 3 碼或掃描 QR Code"> | <img src="public/screenshot-numbers.png" width="240" alt="獎號分頁：各獎項號碼與領獎期間"> | <img src="public/screenshot-records.png" width="240" alt="紀錄分頁：歷史紀錄、領獎提醒與領獎地點"> |

---

## 為什麼做這個

每兩個月對一次發票，既麻煩又容易漏掉。手動查獎號要開好幾個頁面，電子發票寄到 Gmail 更是淹沒在收件匣裡。雲端發票另外還有專屬獎，每期中獎號碼超過 400 萬筆，自己根本對不完。這個工具把這些對獎方式放在一起。

---

## 功能

網站分成四個分頁：**對獎**（輸入號碼、掃描、雲端發票專屬獎）、**獎號**、**Gmail**、**紀錄**；右上角是**手機條碼**。手機的分頁列在畫面底部，切換時不會中斷輸入或進行中的 Gmail 掃描。

### 輸入號碼對獎

- 輸入末 3 碼或完整 8 碼，比對選取的期別與前一期。
- 「連續對獎」預設開啟：沒中只顯示一行結果，直接打下一張；末 3 碼對中時，再輸入完整 8 碼確認獎項（也可以先略過）。如果直接打了完整 8 碼，會另外用完整號碼對一次並詢問，不會漏掉中獎。
- 沒中時會寫明比對了哪幾期，並提醒還沒開獎的發票先留著。
- 貼上的號碼含有英文字軌時（例如 `AB12345678`），會一起比對雲端發票專屬獎；用電腦鍵盤也可以直接打字軌。
- 可以一次貼上多個號碼（最多 200 個），例如備忘錄或訊息裡的清單，列出中獎、要確認與沒中的張數；讀不出號碼的行會列出來。含英文字軌的，可以再一起比對雲端發票專屬獎。
- 只列出還能領獎的期別（領獎末日遇週六、週日順延到週一），新一期開獎後自動切到最新一期。

### 查看獎號

- 列出各期的中獎號碼、獎金與領獎期間；頭獎末 3 碼標成紅色，相同就至少中六獎。

### 掃描 QR Code

- 用相機即時掃描或上傳照片，依發票日期自動選擇期別，不需要 API 金鑰；可以連續掃描一疊發票。
- 照片同時拍到左右兩個 QR Code 時，會自動尋找左側那個。
- 掃到會員、LINE、優惠券等其他 QR Code 時會提示，不會記錄。
- 沒有 QR Code 的發票，可以填入自己的 Gemini API 金鑰，用 AI 辨識照片；上傳的照片讀不到 QR Code 時，才會出現這個選項。

### Gmail 自動對獎

- 授權後搜尋 Gmail 中的電子發票通知信，讀取信件內文與 PDF 附件，每次最多 200 封；掃描途中可以停止，已找到的中獎發票會保留。
- 搜尋範圍是期別第一天到最後一天再多 2 天，月底開立、隔天才寄到的發票不會漏掉。
- 信中有發票日期時依發票日期對獎；屬於尚未開獎期別的發票，會標示所屬期別與開獎日。
- 同時比對雲端發票專屬獎（依字軌下載清單，通常 1～5 MB）；清單較慢時先顯示一般獎項的結果，下載完成再補上。
- 信中有標示「發票號碼」時只採用標示的號碼，不會把訂單編號當成發票；沒有標示時（例如 Google Payments 只在附件檔名寫號碼）才採用所有「英文 2 碼＋數字 8 碼」的號碼。

### 雲端發票專屬獎

- 輸入英文字軌＋8 碼，比對百萬元、兩千元、八百元、五百元獎；由字軌判斷屬於哪一期。
- 清單在需要時才下載：百萬元、兩千元、八百元獎每期約 0.4 MB；五百元獎每期約 435 萬筆，依字軌分檔，只下載用得到的字軌（每個約 0.2 MB）。
- 下載失敗或還沒公布時會說明，不會誤報沒中獎。

### 中獎後與歷史紀錄

- 顯示預估實拿金額（三獎以上扣 20% 所得稅、五獎以上與專屬獎扣 0.4% 印花稅；設定自動匯款的免印花稅）、應備文件與領獎期間。
- 依獎項說明去哪裡領獎（超商、信用合作社與農漁會，或指定銀行），並可用 Google 地圖找附近的地點。
- 中獎紀錄可以標記「已領」；還沒領的會提醒張數與最近的領獎期限，14 天內到期的會在該筆標出截止日。
- 末 3 碼和特別獎或特獎相同時還不能確定中獎，紀錄會標示「請輸入 8 碼確認」；按「輸入 8 碼」就能接著輸入完整號碼。
- 開獎日與領獎期限可以加入 Google 日曆，或下載 `.ics` 檔給 iPhone 等其他行事曆。
- 換手機時可以下載備份檔再還原；還原只加入缺少的紀錄，不刪除現有的，備份檔不含 Gemini 金鑰。
- 對獎時還沒開獎的發票，開獎後再開啟網站會自動重新對獎，在任何分頁都看得到結果。
- 最多保留 300 筆，超過時先刪最舊的未中獎紀錄；可只看中獎、刪除單筆，並把掃描過的發票匯出成 CSV。

### 手機條碼

- 右上角的「條碼」可以顯示自己的手機條碼（載具），結帳時給店員掃描；輸入一次就會記住，沒有網路也能用。
- 顯示時螢幕不會自動關閉（瀏覽器支援時）；轉成橫的可以放大條碼。

### 安裝到手機桌面與離線使用

- 「對獎」下方有安裝引導：Android 的 Chrome 等瀏覽器可以一鍵安裝，iPhone 顯示加入主畫面的步驟；從 LINE、Facebook 等內建瀏覽器打開時，引導改用一般瀏覽器。
- Android 長按桌面圖示，可以直接選「掃描」、「手機條碼」、「獎號」或「紀錄」。
- iPhone 桌面版和 Safari 的資料是分開的，已有紀錄時請先下載備份檔，安裝後再還原。
- 沒有網路也能開啟，用上次下載的獎號輸入號碼或掃描 QR Code 對獎，也能顯示手機條碼（Gmail、雲端發票專屬獎與 AI 辨識需要網路）。

### 深色模式

- 跟著手機或電腦的系統設定自動切換，不需要另外設定。

### 使用限制

- 掃描紙本 QR Code 的發票已經印出，不能領雲端發票專屬獎，所以不比對。
- 對獎結果僅供參考，請以財政部公告為準。

---

## 隱私

這個網站沒有自己的伺服器，也不使用追蹤或分析工具；頁面會從 Google 載入字型與登入元件。

| 資料 | 存放與傳送 |
|------|------|
| 歷史紀錄、掃描的發票、Gemini 金鑰 | 只存在你的瀏覽器（localStorage）；自行下載的備份檔包含紀錄，不含金鑰 |
| 手機條碼 | 只存在你的瀏覽器，不會傳送出去，也不放進備份檔 |
| Gmail 信件 | 按下掃描後才讀取（`gmail.readonly`，只能讀取），內容只在瀏覽器中處理，中獎的發票會存入歷史紀錄 |
| Gmail 存取權杖 | 只放在記憶體，關閉網頁就消失；可隨時按「中斷連線」撤銷授權 |
| 雲端發票專屬獎 | 在瀏覽器中比對；向 GitHub 下載清單時，只看得出查詢哪個英文字軌，不會送出發票號碼 |
| 發票照片 | QR Code 在瀏覽器中辨識；只有自行設定金鑰並使用 AI 辨識時，照片才會傳給 Google Gemini |

---

## 技術架構

| 分類 | 技術 |
|------|------|
| 前端框架 | React 19 + TypeScript |
| 建置工具 | Vite 8 |
| 樣式 | Tailwind CSS（建置時產生，不使用 CDN）；深色模式的顏色集中在 `darkColors.js` |
| QR Code／PDF | jsQR、pdf.js |
| AI 圖片辨識（選用） | Google Gemini API（直接呼叫，不使用 SDK） |
| 獎號資料 | 財政部官方 RSS、雲端發票專屬獎 PDF 清單 |
| Gmail 整合 | Google OAuth 2.0 + Gmail API |
| 離線與加到主畫面 | Service Worker、Web App Manifest |
| 網站與排程 | GitHub Pages、GitHub Actions |
| 測試 | Vitest + Testing Library + jsdom |

---

## 本機執行

**前置需求**：Node.js 24.15 以上（22 版需 22.22.2 以上）。只用輸入號碼與 QR Code 對獎時，不需要任何金鑰或設定。

```bash
git clone https://github.com/makodo123/smart-invoice.git
cd smart-invoice
npm install
```

`.npmrc` 設定了 `ignore-scripts=true`，安裝套件時不執行安裝腳本；目前的套件都不需要。之後加入需要安裝腳本的套件時，請先確認來源再個別執行。

要測試 AI 辨識或 Gmail 時，再建立 `.env.local`（可複製 `.env.example`；這個檔案不會提交到 Git）：

```
GEMINI_API_KEY=你的金鑰
VITE_GOOGLE_CLIENT_ID=你的GoogleOAuth網頁用戶端ID
```

啟動開發伺服器：

```bash
npm run dev
```

開啟 <http://localhost:3000/smart-invoice/>。開發伺服器只接受本機連線（開發模式的程式含有你的 Gemini 金鑰）；要讓同一個 Wi-Fi 的手機連進來測試時，改用 `npm run dev -- --host`。

> **Gemini 金鑰安全性**：打包進前端的金鑰任何人都能從網頁原始碼取得，所以 `npm run build` 預設**不會**把 `GEMINI_API_KEY` 打包進去（`npm run dev` 仍會使用）。正式版的使用者可以輸入自己的金鑰（只存在該瀏覽器）：上傳的照片讀不到 QR Code 時，「快速對獎」會出現啟用 AI 圖片辨識的選項。若已在 Google Cloud 限制金鑰可用的網域，仍想打包進去，請設定 `GEMINI_EMBED_KEY=true`。

### Gmail 自動對獎設定

1. 在 Google Cloud 專案啟用 Gmail API，並建立「網頁應用程式」OAuth Client ID。
2. 在 Authorized JavaScript origins 加入正式網址 `https://makodo123.github.io`，開發時再加入 `http://localhost:3000` 與 `http://127.0.0.1:3000`。
3. 正式版的 Client ID 已寫在 `.env.production`（`npm run build` 會自動讀取）。本機開發請在 `.env.local` 設定 `VITE_GOOGLE_CLIENT_ID`，並重啟開發伺服器。

Client ID 是公開資訊，可以提交進 repo；保護它的是上面的 Authorized JavaScript origins。本專案在瀏覽器內取得權杖，不使用也不需要 Client Secret。

登入時出現 `redirect_uri_mismatch`，表示目前的網址還沒加入第 2 步的 Authorized JavaScript origins；儲存後通常要等 5～10 分鐘才生效。沒有設定 Client ID 時，網站會顯示尚未開放 Gmail 對獎。

`gmail.readonly` 屬於 Google 的受限範圍：OAuth 同意畫面為「測試中」時，只有加入「測試使用者」的帳號（上限 100 個）可以登入；要開放給所有人需通過 Google 審核。

### 部署

網站放在 GitHub Pages，內容是 `gh-pages` 分支；**推上 `main` 不會自動部署**。更新網站時執行 `npm run build`，再用 `dist/` 的內容取代 `gh-pages` 分支。

- 修改 `public/sw.js`、`manifest.webmanifest` 或圖示時，要更新 `sw.js` 的 `VERSION`，已安裝的使用者才會換成新版。
- Fork 後部署到自己的網址時，要一併修改 `vite.config.ts` 的 `base`、`services/gemini.ts`、`services/cloudPrizes.ts`、`services/cloudFiveHundred.ts` 中的 GitHub 資料網址，以及 `.env.production` 的 Client ID。

### 安全性

- **內容安全政策（CSP）**：正式版頁面帶有 `Content-Security-Policy`（設定在 `csp.ts`，由 `vite.config.ts` 只在 `npm run build` 時加入；開發模式需要內嵌程式所以不套用）。只允許執行自己的程式與 Google 登入元件，並載入 Google 字型；資料只能送到獎號來源、Gmail、Google 登入與 Gemini；新增外部服務時要一併更新 `csp.ts`。
- **PDF 與信件解析**：pdf.js 6 起不使用 `eval`，PDF 內容不會觸發動態產生的程式碼；信件文字先合併連續空白再比對，避免惡意信件讓網頁卡住。信件與 PDF 都限制讀取的大小，PDF 另外限制頁數（前 50 頁）與時間；每封信最多採用 100 張發票、讀 10 個 PDF。Gmail 掃描的結果不會取代或擠掉既有的中獎紀錄，一次最多存入 50 筆。
- **防止嵌入**：正式版被其他網頁用 iframe 嵌入時只顯示連結，不顯示功能（GitHub Pages 不能設定 `frame-ancestors`）。
- **共用網域**：同一個 `github.io` 帳號下的網站共用瀏覽器儲存空間；其他網站如果有漏洞，就可能讀到這裡的歷史紀錄、手機條碼與 Gemini 金鑰。離線快取的名稱帶有 `smart-invoice-`，更新時只清理自己的。
- **官方獎號檔**：RSS 會原樣放在網站上，所以更新時先檢查（`scripts/invoiceFeed.mjs`），含有不明的命名空間、DOCTYPE、樣式表等可能讓瀏覽器執行程式的內容就拒絕，保留原有獎號。
- **套件**：不執行安裝腳本（見 `.npmrc`），降低惡意套件在安裝時執行程式的風險。
- **GitHub Actions**：外部 actions 以 commit 編號固定版本；`.github/dependabot.yml` 每月開 PR 更新 actions 與 npm 套件。
- **金鑰**：正式版不打包 Gemini 金鑰；Google OAuth Client ID 是公開資訊，不使用 Client Secret。

### 測試

```bash
npm test
```

推上 `main` 或開 PR 時，GitHub Actions（`.github/workflows/ci.yml`）會自動執行型別檢查、`npm test` 與正式版打包，失敗時會收到 GitHub 通知。

| 檔案 | 測試內容 |
|------|------|
| `tests/checkLogic.test.ts` | 對獎邏輯（見下方） |
| `tests/usability.test.ts` | 期別判斷、領獎期限、日期解析、CSV 匯出、歷史紀錄與重新對獎 |
| `tests/backupAndCalendar.test.ts` | 備份與還原（包含被改過的檔案）、已領獎標記、行事曆檔案 |
| `tests/cloudPrizes.test.ts` | 雲端發票專屬獎的比對、下載與官方清單轉換 |
| `tests/robustness.test.ts` | 儲存空間不足、資料損壞、獎號較晚更新、惡意信件、AI 錯誤說明 |
| `tests/geminiApi.test.ts` | 送給 Gemini 的內容、回應解析與錯誤說明（使用模擬的 Gemini） |
| `tests/winningFeed.test.ts` | 多個獎號來源時採用最新一期 |
| `tests/qrPhoto.test.ts` | 照片同時拍到左右兩個 QR Code |
| `tests/pdfInvoices.test.ts` | PDF 附件，包含有密碼的帳單與惡意 PDF |
| `tests/gmailLogin.test.ts` | Google 登入的各種失敗情況、忙碌時重試、中斷連線（使用模擬的 Google） |
| `tests/invoiceList.test.ts` | 從貼上的文字找出多個發票號碼 |
| `tests/mobileBarcode.test.ts` | 手機條碼的格式與 Code 39 圖樣 |
| `tests/darkColors.test.ts` | 深色模式的顏色有沒有漏掉、文字對比夠不夠 |
| `tests/csp.test.ts` | 內容安全政策 |
| `tests/siteSecurity.test.ts` | 官方獎號檔的安全檢查、離線快取只清理自己的 |
| `tests/install.test.ts` | 安裝到手機桌面的方式判斷，manifest 的圖示、捷徑與截圖 |
| `tests/ui/` | 模擬使用者操作畫面，固定今天的日期，結果不會隨時間改變 |

`tests/checkLogic.test.ts` 以 6 期財政部真實開獎號碼（`tests/fixtures/` 的固定快照）測試對獎邏輯，將 `checkInvoice` 的結果與依官方給獎規則獨立實作的比對函式核對，共 24,132 組：

| 項目 | 組數 |
|---|---|
| 特別獎、特獎完整 8 碼 | 12 |
| 頭獎～六獎邊界（與頭獎末 k 碼相同、第 k+1 碼不同） | 108 |
| 只和特別獎／特獎末 7 碼相同（應不得獎） | 12 |
| 末三碼 000–999 窮舉 | 6,000 |
| 隨機 8 碼號碼交叉比對（固定亂數種子） | 18,000 |

---

## 資料來源

領獎地點依[財金資訊公司公告的兌獎據點](https://www.fisc.com.tw/TC/News/Content?CAID=8c3e35f6-30d4-4a87-9c16-da80241c1be1&CTID=4f6dccd9-fccd-4ebb-b2ee-2e925bf4fe0f)整理（2026/12/31 核對），寫在 `utils/prize.ts` 與 `components/ClaimPlaces.tsx`，公告變更時要一併修改。

獎號來自[財政部官方 RSS](https://invoice.etax.nat.gov.tw/invoice.xml)。瀏覽器不能直接讀取官方網址，所以由 GitHub Actions（`.github/workflows/update-invoice-feed.yml`）每天同步到 `public/invoice.xml`，開獎日 14:10～22:10 每小時再同步一次（GitHub 排程可能延遲）。檔案不完整或含有可疑內容時不更新，該次排程會顯示失敗。

雲端發票專屬獎來自[財政部公布的 PDF 清單](https://invoice.etax.nat.gov.tw/cloudNowNumber.html)。排程發現新清單時自動轉換，並檢查標題、期別、筆數與排序，不符合就不更新：

| 獎項 | 排程 | 存放位置 |
|------|------|------|
| 百萬元、兩千元、八百元 | `update-invoice-feed.yml` | `public/cloud-prizes/` |
| 五百元 | `update-cloud-500.yml` | `cloud-prizes-500` 分支 |

`cloud-prizes-500` 分支每次更新都整個取代、不留歷史，請不要手動修改或刪除。

網站同時向多個來源取得獎號，採用期別最新的一份；全部連不上時，改用上次下載的獎號或程式內建的備援資料，並在畫面上提示。

---

## License

[MIT](LICENSE)
