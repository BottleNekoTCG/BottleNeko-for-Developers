# BottleNeko 開發者平台

[![CI](https://github.com/BottleNekoTCG/BottleNeko-for-Developers/actions/workflows/ci.yml/badge.svg)](https://github.com/BottleNekoTCG/BottleNeko-for-Developers/actions/workflows/ci.yml) [Apache-2.0](LICENSE)

BottleNeko 的公開牌組 API、開發者文件、申請與審核管理台。開發者完成信箱驗證並送出申請，由管理員決定是否開通、使用期限及配額。核准後，平台透過一次性連結交付 token。

The BottleNeko developer portal provides a read-only public WS deck API, authenticated API documentation, MCP integration, and an owner-managed approval and token workflow.

[正式網站](https://developers.bottleneko.app/) · [申請 API](https://developers.bottleneko.app/apply) · [開發者管理](https://developers.bottleneko.app/developer) · [API 文件](https://developers.bottleneko.app/docs) · [版本紀錄](https://developers.bottleneko.app/changelog) · [開發者回饋](https://developers.bottleneko.app/feedback)

## 試用貓罐子登入

[GitHub 範例與設定步驟](examples/bottleneko-login/) · [下載單檔 HTML](https://raw.githubusercontent.com/BottleNekoTCG/BottleNeko-for-Developers/main/examples/bottleneko-login/index.html) · [網站 SDK 教學](https://developers.bottleneko.app/docs#bottleneko-sdk)

將原始 HTML 另存為 `index.html`，開啟後按「載入示範牌組」即可離線試用。要實際讀取自己的公開和私人 WS 牌組，請從[開發者管理](https://developers.bottleneko.app/developer)取得公開的 SDK clientId，替換 `YOUR_SDK_CLIENT_ID`，再將檔案放到已登記的 HTTPS 網站。網頁內不需要任何密鑰。

## 開發者使用流程

1. 在申請頁填寫應用、使用情境、預估查詢量及聯絡信箱。商用須說明資料如何展示、保存或提供第三方，並由貓罐子逐案書面核准。
2. 完成人機與信箱驗證，閱讀條款並送出。申請人會收到收件確認，管理員也會收到待審通知。
3. 核准後，以通知信的一次性連結領取 token。把 token 存入應用後端的密鑰設定，並用它解鎖 API 文件、下載 OpenAPI 或呼叫 API。

**請保存應用名稱和原聯絡信箱。** 申請人自行命名，核准後直接沿用，管理台無法改名。換發時若忘記名稱，請在原信箱搜尋「BottleNeko 已收到你的開發者申請」，查看「應用名稱」一欄。舊 token 的顯示名稱若不同，請以原申請為準。管理員直接建立、沒有申請紀錄的 token 請洽管理員處理。

同一已驗證信箱以相同的應用名稱或網址送件時，平台會顯示既有待審或已核准的狀態。遺失 token 時，可從網站頁尾進入[補發 token](https://developers.bottleneko.app/recover)，填寫原申請的應用名稱並驗證原聯絡信箱。平台會把一次性領取連結寄到原信箱，最長有效一小時。開發者確認領取時，舊 token 才會失效，新 token 沿用原權限、期限、配額及當期已用配額。管理台的 token 歷程會記錄補發請求與領取時間。

商用與非商用核准後皆可使用目前的全部牌組格式，商用仍依書面核准用途與條件使用。完整規範請參考 [服務條款](https://developers.bottleneko.app/legal/terms)、[API 使用規範](https://developers.bottleneko.app/legal/api-usage)及[隱私權政策](https://developers.bottleneko.app/legal/privacy)。

## API 快速參考

新串接請使用固定的 `https://developers.bottleneko.app/api/` 前綴。既有應用可沿用原網址和 token。版本號用於記錄發布內容，無須隨版本改動 URL。SDK、MCP 和 OAuth 各自的入口保持不變。

以 HTTPS 及 `Authorization: Bearer <TOKEN>` 呼叫。以下是公開的介面摘要，最新規格、完整回應範例與測試操作可用 token 在文件頁取得。

| 方法及路徑 | 功能 |
| --- | --- |
| `GET /api/ws/decks/{code}` | 查詢一副 WS 公開牌組。預設 `json`，亦支援 `txt`、`card`。 |
| `POST /api/ws/decks/batch` | 查詢 1–10 副，傳入 `{"codes":["CODE1","CODE2"]}`。允許同樣三種格式，結果保留輸入順序和重複項。 |
| `GET /api/token/usage` | 查自己的到期時間、配額、已用、剩餘及重置時間。免扣牌組查詢配額。 |
| `GET /api/docs`、`GET /api/docs/openapi.json`、`GET /api/docs/guide.md` | 查詢目前文件、下載 OpenAPI 或 Markdown 串接指南。 |

| 格式 | 回應 |
| --- | --- |
| `json` | 牌組名稱、代碼、卡片、公開作者資訊、標題及描述。卡片含 ID、標題、類型、顏色、等級、費用、攻擊力、魂傷、稀有度、判定圖示、特徵和效果。 |
| `txt` | 單副使用 `text/plain`，批次各項使用 `txt` 欄位。沿用主站「卡片 TXT」，`group`、`en`、`rare` 只在此格式生效。 |
| `card` | 牌組代碼、名稱、卡片 ID 和張數。相同完整 ID 合計張數。 |

```sh
curl --fail-with-body \
  -H "Authorization: Bearer ${BOTTLENEKO_TOKEN}" \
  'https://developers.bottleneko.app/api/ws/decks/DECK_CODE?format=card'
```

單筆及批次查詢只提供已上架且明確公開的 WS 牌組，其他可見性狀態或查無牌組均回傳 `404`。批次各項獨立回報，成功資料在 `deck` 或 `txt`，失敗含 `error` 和對應狀態碼。批次依輸入副數扣配額，已放行後的查無與上游錯誤也會計入。超限會回傳 `429` 和 `Retry-After`。日配額於 UTC 00:00（台灣 08:00）重置。

### 使用貓罐子登入

一般 API 申請與瀏覽器 SDK 分開。開發者以自己的 token 進入 `/developer` 查看應用與用量。需要登入功能時，在「開發者管理」首次登記自己控制的 HTTPS 網站來源，即可取得公開的 SDK clientId。之後變更網站須聯絡管理員。API 文件只提供串接教學和程式範例。

從 `https://developers.bottleneko.app/sdk.js` 載入 SDK，使用公開 clientId 建立 `bn`，在使用者點擊事件內呼叫 `await bn.login()`。使用者在主站明確同意後，`await bn.getMyDecks()` 會取得該帳號的公開與私人 WS 牌組摘要，排除下架及已刪除的牌組。使用者可從主站的[已連結的應用](https://bottleneko.app/developer/authorize)撤銷授權。

`GET /api/ws/me/decks` 僅接受 `decks.read` 使用者授權，最長有效 15 分鐘，每頁計一次應用配額。自行部署需設定獨立的 [WS 帳號列表唯讀函式](deploy/ws-account-decks.sql) 及登入服務。需要建立自己網站工作階段的應用，可另外登記後端 OpenID Connect 回呼網址，並讀取[正式發行者設定](https://auth.bottleneko.app/.well-known/openid-configuration)。

[查看貓罐子登入串接規格及部署設定](docs/bottleneko-sign-in.md)。

### MCP 與 AI 串接

使用 Streamable HTTP 連線至 `https://developers.bottleneko.app/mcp`，並設定同一把 Bearer token。可呼叫 `get_developer_guide`、`get_token_usage`、`query_ws_deck` 和 `query_ws_decks`。REST 和 MCP 共用配額。

公開的 [AI 串接指南](https://developers.bottleneko.app/docs/ai)、[`llms.txt`](https://developers.bottleneko.app/llms.txt) 及 [API 發現目錄](https://developers.bottleneko.app/.well-known/api-catalog) 提供入口和驗證方式。

## 本機開發與測試

請使用 Node.js 24 和 npm。

```sh
npm ci
npm run dev
```

- 開啟 [本機首頁](http://127.0.0.1:5173/)。從終端機取得本機測試密碼，再進入 [本機管理台](http://127.0.0.1:5173/admin) 建立 token；如已設定 `ADMIN_PASSWORD_HASH`，使用該密碼。
- 本機模式使用 `data/test.sqlite`、獨立的本機 vault 金鑰及 `bn_test_` token。既有測試資料若有專用金鑰，可用 `DEV_TOKEN_ENCRYPTION_KEY` 沿用。真實 Gmail 與 GitHub Issue 發佈由正式模式啟用。
- 用 `DEMO2026` 查詢示範牌組，或用 `PRIVATE2026`、`HIDDEN2026`、`UNLISTED2026` 檢查不可見牌組行為。

```sh
npm run lint
npm test
npx playwright install --no-shell chromium
CHROME_CHANNEL=chromium npm run test:browser
```

瀏覽器測試先建置網站，再以本機測試資料驗證桌面、手機、PWA、管理台、申請通知與回饋工作流程。系統 Chromium 函式庫和瀏覽器可用 `npx playwright install --with-deps --no-shell chromium` 一併安裝。預設也可用已安裝的 Google Chrome 執行 `npm run test:browser`。

執行 `BN_LAYOUT_AUDIT=1 npm run test:browser` 可加測 320 到 1440 像素的 8 種寬度及明暗模式。檢查公開頁面、登入表單、開發者管理、管理台與文件各主題，包含導覽列白底、Logo 配色及手機目錄高度。測試使用隔離資料，不會登入真實帳號。

### 網站語言與 i18n

網站支援繁體中文、English、日本語。讀者可從頁首的地球圖示切換，管理台也有同樣的選單。首次開啟依瀏覽器語言選擇，未支援的語言預設顯示繁中。可用 `?lang=zh-Hant`、`?lang=en` 或 `?lang=ja` 指定語言。手動選擇優先於瀏覽器設定，第一方 Cookie `bn_lang` 只記錄語言代碼，保存一年。

- 繁中原文作為訊息鍵。Vue 元件從 `src/i18n.js` 引入 `t`，在範本或 `computed` 內呼叫。使用 `t('請在 {0} 秒後再試。', seconds)` 插入數字。含連結或程式碼的句子使用 `Message` 和有編號的插槽內容，讓各語言調整順序。譯文不含 HTML。
- 同步更新 `shared/locales/en.json`、`shared/locales/ja.json`。網頁和伺服器共用 `shared/i18n.mjs`。法律頁以 `docs/legal` 各版本的繁中原文為基礎，參考譯文存放在 `server/legal-text.json`。離線提示由 `public/pwa/offline.js` 提供，更新離線資源時一併調整快取版本。
- 應用名稱、表單送出值、API 路徑與回應原文保持不變。語言偏好只適用於網站，寄送的郵件、OpenAPI、機器可讀文件及 MCP 維持既有內容。
- 執行 `npm test` 檢查翻譯鍵、插值、條款連結與頁面中繼資料。執行 `BN_LAYOUT_AUDIT=1 npm run test:browser` 檢查三語版面及切換後的表單和文件狀態。

### SEO 與社群分享

公開頁面在伺服器回傳的 HTML 中提供獨立標題、摘要、canonical、Open Graph 與 X 大圖標籤。網址取自 `APP_ORIGIN`。站點地圖位於 `/sitemap.xml`，管理台、開發者管理、領取及換發頁標記為 `noindex`。

首頁設計更新後，在有繁體中文字型的環境執行 `npm run capture:share`。這個指令會建置網站，在本機用 Chrome 擷取未登入的首頁，再重建包含新圖的網站。若使用 Playwright Chromium，請設定 `CHROME_CHANNEL=chromium`。檢查並一併提交 `public/social/home.png`（Facebook 與 Discord，1200 × 630）及 `public/social/home-x.png`（X，1200 × 600）。Fastify 依檔案內容產生圖片版本參數。

`npm run test:browser` 會用三種爬蟲識別字串檢查原始 HTML 與圖片。上線後需確認公開網址能從外網免登入取得圖片，並在各平台確認預覽和快取。Facebook 可使用 [分享偵錯工具](https://developers.facebook.com/tools/debug/) 重新抓取。

## 架構與正式部署

| 位置 | 職責 |
| --- | --- |
| `src/`、`public/` | Vue 網站、管理台、API 文件、法律頁導覽、回饋與 PWA。 |
| `server/` | Fastify REST、MCP、Firebase 管理員驗證、SQLite、信件和 GitHub App 整合。 |
| `deploy/ws-public-deck.sql` | WS 資料庫的唯讀函式，只回傳已公開且上架的資料。 |
| `shared/`、`docs/legal/` | API 版本紀錄、共用路徑及各版公開條款。 |
| `tests/` | 測試 API、WS 資料庫權限、GitHub/Gmail 流程與瀏覽器操作。 |

1. 參考 [`.env.example`](.env.example) 設定 HTTPS 的 `APP_ORIGIN`、Firebase Web 設定、唯一管理員 UID、WS 資料庫連線與密鑰。部署網域須加入 Firebase 授權網域。Google、Apple 及帳密方式依 Firebase 專案啟用。
2. 在 WS 資料庫建立專用的 `developer_platform_reader` 登入角色，並由有讀取牌組權限的遷移角色套用 [WS 資料庫函式](deploy/ws-public-deck.sql)。讓平台角色只能連線、使用 `developer_api` schema 和執行函式。正式的 JSON 與 TXT 詳情也會向 BottleNeko WS API 取得並再次驗證可見性。
3. 產生獨立的 `TOKEN_ENCRYPTION_KEY`，例 `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`。部署或還原時沿用對應金鑰，並將密鑰和持久化 SQLite 備份分開保管。
4. 在部署主機執行 `docker compose up -d --build`，並以受信任的 HTTPS 反向代理轉送至 `127.0.0.1:4174`。保留 `Host`、`Origin` 和 `Authorization`，並停用私密或動態路徑的快取。使用 Cloudflare 時，將 origin 限制為受信任的代理可存取，避免客戶端自行送入代理身分標頭。
5. 進入管理台的「開發者申請 → Gmail 寄信設定」儲存平台寄件帳號的 Google 應用程式密碼。Gmail 會寄信箱驗證、收件回覆、待審通知及 token 領取連結。新申請的待審通知收件人由 `APPLICATION_REVIEW_EMAIL` 設定。驗證碼有效 10 分鐘，初次核准的領取連結最長有效 72 小時，補發的領取連結最長有效一小時。
6. 啟用匿名回饋的正式發佈時，將有 Issues 讀寫權限的 GitHub App 安裝在開發者平台儲存庫，並在環境設定 App ID、安裝 ID、slug 及 Base64 編碼私鑰。平台保存回饋後即用 Octokit 建立公開 Issue，暫時失敗會重試及去重。若使用原有 GitHub Actions 備援，停用 App 直連設定，部署 `FEEDBACK_SYNC_KEY` 到兩端後再重新啟用備援工作流程。

管理台提供應用審核、配額及到期設定、token 換發、暫停、恢復和撤銷，以及用量和管理紀錄。開發者 token 使用摘要驗證，可查看的副本以 AES-256-GCM 加密。用量紀錄預設保留 30 天；申請資料依隱私政策處理，並綁定送出時的條款版本。平台管理工作階段由應用持有，登出即撤銷該次工作階段。

正式站啟用前，用營運方控制的測試資料查驗 Firebase、Gmail、公開牌組讀取、MCP 和 GitHub App。確認反向代理不記錄憑證、Cookie 或私密內容，並保留 SQLite 還原能力。

## API 發版流程

設計規格前，先用不同應用的情境確認欄位與操作能否共用。發布後保留既有的路徑、方法、參數、預設值、回應格式、分頁、錯誤與授權行為。額外資料或不同語意應透過獨立操作或由開發者選用的功能提供，避免改動既有預設回應。

建置時會將每個 OpenAPI 操作、資料模型和驗證方式與 `scripts/published-api.json` 比對。發現差異時先還原已發布的契約。若有新增項目，審查後僅追加檢查程式列出的新指紋。執行 `npm test` 和 `npm run test:browser` 驗證新舊用戶端、配額與 SDK 串接。

對外 API 或 MCP 更新時，在 `server/catalog.mjs` 更新版本，並在 `shared/api-changelog.mjs` 新增日期、變更與串接影響。用 `npm run changelog:check -- --fingerprint` 取得目前規格指紋，再執行 `npm run changelog:check` 與建置。網站同時提供 [Markdown 版本紀錄](https://developers.bottleneko.app/changelog.md)。

## 貢獻、回報與授權

先閱讀 [貢獻指南](CONTRIBUTING.md)。一般問題可透過 [回饋頁](https://developers.bottleneko.app/feedback) 或 [GitHub Issues](https://github.com/BottleNekoTCG/BottleNeko-for-Developers/issues) 提出；安全問題請使用 [私下回報方式](SECURITY.md)。

本專案程式碼依 [Apache License 2.0](LICENSE) 授權。正式服務使用 [BottleNeko 的服務條款與 API 使用規範](https://developers.bottleneko.app/legal/terms)。BottleNeko、Firebase 登入提供者與卡牌內容相關商標，各依權利人提供的授權使用。
