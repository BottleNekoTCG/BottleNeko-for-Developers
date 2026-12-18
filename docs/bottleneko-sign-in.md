# 使用貓罐子登入

[GitHub 登入範例](https://github.com/BottleNekoTCG/BottleNeko-for-Developers/tree/main/examples/bottleneko-login) · [單檔 HTML](../examples/bottleneko-login/index.html) · [瀏覽器 SDK 教學](https://developers.bottleneko.app/docs#bottleneko-sdk)

下載單檔網頁，直接開啟並按「載入示範牌組」即可離線預覽。要讀取自己的牌組，請按下方步驟取得公開 clientId，取代檔案中的 `YOUR_SDK_CLIENT_ID`，再放到已登記的 HTTPS 來源。請勿將開發者 token 填進網頁。

## 從申請到第一個登入按鈕

只需要查詢公開牌組時，完成申請並取得開發者 token 即可。瀏覽器 SDK 為選用功能，在「開發者管理」啟用。若平台尚未提供 SDK，仍可查看應用及用量。

1. **開發者申請**　從平台首頁選「開發者申請」，輸入聯絡信箱，完成人機驗證，按「寄出驗證碼」。在 10 分鐘內輸入信中的六位數字。填寫聯絡資料、應用及用途，商用請另行說明。閱讀條款及個資告知後勾選同意並送出。應用網址可選填，不會自動開通登入。
2. **管理員審核**　從通知信前往「開發者申請」，按「審核」→「核准並設定 token」。確認用途和配額後按「確認核准並發放」。瀏覽器 SDK 不需要管理員事先設定。
3. **開發者領取**　從核准信開啟一次性連結，按「確認領取」→「複製 token」。先存入後端密鑰設定或密碼管理器。若遺失，請前往[補發 token](https://developers.bottleneko.app/recover)。
4. **選用貓罐子登入**　按「前往開發者管理」或從網站標頭進入 `/developer`，貼入開發者 token，按「進入管理」。在「貓罐子登入」填入你控制的 HTTPS 網站來源，按「申請並啟用貓罐子登入」。首次送出會自動產生公開 clientId，無需再次審核。不會增加原核准的商用範圍。
5. **建立網頁**　從管理頁按「開啟 API 文件」，同一分頁可繼續使用 token。選「瀏覽器 SDK」→「複製 SDK 範例」，存成 `index.html`，發布到已登記網站。範例已帶入此應用公開的 clientId。直接雙擊本機 HTML 無法驗證網站來源。
6. **使用者授權**　訪客按「使用貓罐子登入」，在貓罐子視窗核對應用、網站、帳號與權限，按「同意並繼續」。視窗關閉後原頁顯示牌組總數與清單。按「取消」則不會讀取牌組。開發者可回管理頁更新用量，管理員可到「使用紀錄」查看每頁查詢的扣額。

若按鈕在 `https://shop.example.com/decks/index.html`，網站來源請填 `https://shop.example.com`。保留非預設連接埠，排除路徑、查詢參數、片段和萬用字元。同一來源的所有頁面都能發起授權。請只登記自己控制的網站。首次登記後，若需變更來源或恢復已停用的 SDK，請聯絡管理員在「Token 管理」編輯。清空既有來源會停用 SDK，換發 token 也無法繞過此限制。

| 資料 | 誰使用 | 使用位置 |
| --- | --- | --- |
| 開發者 token | 開發者 | 解鎖文件、後端查詢公開牌組與用量。不可放入網站前端。 |
| SDK clientId | 已登記的網站 | 公開寫在 HTML，用來識別應用及登記來源。 |
| 使用者 access token | 同意授權的使用者與 SDK | SDK 在記憶體中短暫保管，限讀取該帳號牌組列表。 |

## 在第三方網站讀取我的牌組

在現有按鈕後載入 `<script src="https://developers.bottleneko.app/sdk.js"></script>`。請將範例中的 ID 換成文件提供的 SDK clientId。頁面的 Content Security Policy 需允許從開發者平台載入程式，並連線到開發者平台和發行者。跨來源彈窗須保留 opener 關聯。請從點擊事件直接呼叫登入，避免瀏覽器封鎖。[瀏覽器彈窗行為](https://developer.mozilla.org/en-US/docs/Web/API/Window/open)

```js
const bn = new BottleNeko({ clientId: 'YOUR_SDK_CLIENT_ID' })
const button = document.querySelector('#bn-login')
button.addEventListener('click', async () => {
  button.disabled = true
  try {
    const { accessToken, expiresIn, scope } = await bn.login()
    const decks = await bn.getMyDecks()
    // 使用現有網站的功能顯示 decks。SDK 已在記憶體中保管 accessToken。
  } catch (error) {
    // 在網站上依 error.code 提示使用者，勿自動重開視窗。
    console.warn(error.code)
  } finally {
    button.disabled = false
  }
})
```

SDK 的 `login()` 會檢查網站登記狀態，開啟主站登入與授權頁。使用者同意後，主站只把一次性授權碼和 state 傳回原視窗。SDK 核對訊息的主站來源、視窗和 state，以 PKCE S256 驗證碼交換短效 access token。主站與 SDK 均比對完整來源。[OAuth 瀏覽器訊息安全規範](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.17)

應用 token、Firebase token 和使用者的密碼都不屬於這段程式。使用者 access token 限 `decks.read`，最長 15 分鐘，受應用及 Firebase 憑證到期時間限制。請留在記憶體中，勿放進網址、瀏覽器持久儲存、記錄或分析服務。第三方網站內的其他腳本也可能接觸頁面上的資料，請限制腳本來源。若需在自己的網站辨識帳號或建立登入工作階段，另用下方後端 OIDC 流程。

| SDK 錯誤 | 網站如何處理 |
| --- | --- |
| `popup_blocked`、`popup_closed`、`access_denied`、`login_timeout` | 停止匯入，讓使用者決定是否重試。 |
| `login_in_progress` | 等待現有登入完成。 |
| `invalid_client` | 核對 SDK clientId 和 HTTPS 來源。 |
| `invalid_token` | 清除私人列表。需要時由使用者重新登入及授權。 |
| `rate_limited` | 等待配額重置。 |
| `network_error`、`invalid_response` | 確認連線、網站來源、跨來源設定及服務狀態。 |

### 直接查詢列表

`GET https://developers.bottleneko.app/api/ws/me/decks` 使用 `Authorization: Bearer <使用者 access token>`。只接受 `limit` 和 `cursor`。帳號由授權決定，不接受 UID。每頁預設 50 筆，最多 100 筆，按建立序號由新到舊。下一頁帶上同一把 token 取得的 `nextCursor`，值為 `null` 代表結束。SDK 每次讀取最多 100 筆，自動合併各頁，任一頁失敗則整次回報錯誤。

```json
{"decks":[{"code":"EXAMPLE","title":"練習牌組","visibility":"private","updatedAt":"2026-12-17T01:02:03.000Z"}],"nextCursor":null}
```

舊牌組可能缺少代碼或名稱，以 `null` 表示。只有明確公開才標記為 `public`，其餘標記為 `private`。僅含本人尚在線上的 WS 牌組，不提供私人卡表、編輯或其他帳號權限。一般開發者 token、MCP 與 `openid` 授權均無法取得這個列表。每頁計一次應用配額，包含空頁與通過授權後的來源錯誤。用量記錄只識別應用、路徑範本與用量等資訊，不寫入帳號 UID、分頁游標或牌組內容。

使用者可在主站「已連結的應用」分別撤銷牌組列表或帳號辨識權限。應用暫停、撤銷、換發或設定的來源及回呼異動均會終止既有授權。換發沿用 SDK clientId，更換 SDK 網站來源會產生新的 clientId。

## 後端 OpenID Connect 登入

開發者在自己的網站放置「使用貓罐子登入」按鈕。使用者在貓罐子主站登入並確認後，瀏覽器返回開發者的網站。開發者後端交換授權碼、驗證 ID token，然後建立自己網站的登入工作階段。流程採用 OpenID Connect Authorization Code 與 PKCE S256。[OpenID Connect 規範](https://openid.net/specs/openid-connect-core-1_0.html#CodeFlowAuth)

## 帳號與網站

| 角色 | 操作 |
| --- | --- |
| 開發者 | 在自己的網站加入登入按鈕，提供後端的 HTTPS 回呼網址，處理回呼和 token 交換。 |
| 開發者平台 | 管理員登記應用及回呼網址，開發者從自己的應用文件取用 client_id。 |
| 貓罐子主站 | 顯示目前登入帳號、應用名稱與回呼網域。未登入時沿用主站原本的 Firebase 帳密、Google 或 Apple 登入。 |
| 貓罐子發行者 | 提供 Discovery、授權、簽章公鑰和換發 token 的端點。預定發行者為 [auth.bottleneko.app](https://auth.bottleneko.app/.well-known/openid-configuration)。 |

已有主站工作階段時，使用者直接確認授權。未登入時會先到原本的登入頁。Firebase 可能開啟 Google 或 Apple 視窗，或在支援的裝置上導向其登入頁。Firebase 完成後先回貓罐子，再依已登記的回呼網址返回外部網站。[Firebase 瀏覽器登入導向](https://firebase.google.com/docs/auth/web/redirect-best-practices)

## 串接流程

1. 向貓罐子登記網站的 HTTPS 回呼網址。回呼使用固定網址，例如 `https://example.com/login/bottleneko/callback`。在開發者平台的文件取得 `client_id`。將應用 token 作為該應用的 OAuth client secret 保存於後端。
2. 後端產生隨機的一次性 `state`、`nonce` 和 PKCE verifier，與原瀏覽器的後端工作階段關聯，並記錄期限。用 HTTP 303 將登入按鈕的請求導向授權端點。使用登入工作階段 Cookie 的網站應允許跨站頂層 GET 回呼，例如 HTTPS 下的 `SameSite=Lax` Cookie。[OAuth 回呼與 PKCE 安全規範](https://www.rfc-editor.org/rfc/rfc9700.html#section-2.1)
3. 授權端點為 `GET /oauth/authorize`，參數包括 `response_type=code`、`scope=openid`、`client_id`、已登記的 `redirect_uri`、`state`、`nonce`、`code_challenge` 和 `code_challenge_method=S256`。使用者在主站確認後，回呼收到 `code` 和 `state`。取消時收到 `error=access_denied` 和 `state`。
4. 回呼由後端比對並一次性消耗原工作階段的 `state`。後端向發行者送出 `POST /oauth/token`。以 `application/x-www-form-urlencoded` 傳送 `grant_type=authorization_code`、`code`、原 `redirect_uri` 和 `code_verifier`，並以 `client_secret_basic` 驗證開發者應用。
5. 使用支援 OpenID Connect 的函式庫取得 Discovery 與 JWKS，驗證 ID token 的簽章、`iss`、`aud`、時效及原 `nonce`。以 `iss` 與 `sub` 的組合對應自己的帳號。`sub` 依回呼網域產生，同一貓罐子帳號在不同回呼網域會取得不同的 `sub`。[ID token 驗證](https://openid.net/specs/openid-connect-core-1_0.html#IDTokenValidation)

## 端點與結果

| 端點 | 用途 |
| --- | --- |
| `/.well-known/openid-configuration` | 從發行者讀取 OIDC 設定和實際端點。 |
| `GET /oauth/authorize` | 發起貓罐子登入。 |
| `POST /oauth/token` | 從後端交換一次性授權碼。 |
| `GET /oauth/jwks` | 取得 ID token 簽章驗證的公鑰。 |

交換結果包含 `id_token`、`access_token`、`token_type`、`expires_in` 和 `scope`。ID token 識別本次登入的帳號。Access token 最長有效 15 分鐘，此流程的 `openid` 權限無法查詢個人牌組。兩把 token 和 client secret 都留在後端。回呼完成後轉回乾淨的應用頁面，將回呼查詢字串及憑證排除於日誌和分析工具。

使用者取消時回到登入入口。回呼狀態不符、授權碼過期或交換結果因網路中斷而不確定時，使用新的 `state`、`nonce` 與 verifier 重新登入。遇到 `invalid_client` 時檢查應用設定與密鑰，遇到 `429` 時依 `Retry-After` 等待。

## 部署設定

個人牌組授權說明已納入[服務條款](legal/2026-12-18/developer-terms.md)、[API 使用規範](legal/2026-12-18/api-acceptable-use.md)與[隱私權政策](legal/2026-12-18/developer-privacy.md)。

主站需發布 `/developer/authorize` 與既有登入頁的回跳支援。發行者使用同一站點下的獨立 HTTPS 來源，例如主站 `bottleneko.app` 和發行者 `auth.bottleneko.app`。瀏覽器使用發行者的短效 Cookie 綁定授權請求。反向代理需保留原 Host，服務只在發行者來源提供 OIDC 端點。管理介面由開發者平台的來源提供。

- `ACCOUNT_CONSENT_ORIGIN` 為主站來源，例如 `https://bottleneko.app`。
- `OIDC_ISSUER_ORIGIN` 為單獨的發行者來源，例如 `https://auth.bottleneko.app`。主站的授權頁也要使用此來源。
- `OIDC_SIGNING_JWK` 為只供後端保存的 RSA 私鑰，至少 2048 位元並帶有固定的 `kid`。發行者僅發布公鑰欄位。
- 應用 token 換發時沿用原 OAuth client_id。開發者更新後端保存的 client secret 後即可發起新登入。
- 啟用 SDK 時需先在 WS 資料庫建立獨立的 `developer_account_reader` 登入角色，由具備牌組表讀取權的遷移角色執行 [ws-account-decks.sql](../deploy/ws-account-decks.sql)。不要授予此角色資料表權限，也不要把這項函式權限交給公開牌組讀取角色。以 `WS_ACCOUNT_DATABASE_URL` 設定獨立連線。未設定時，SDK 與列表路由保持關閉，後端 OIDC 可單獨使用。
- API 只把已驗證的 Firebase UID 傳給資料庫。此函式依參數篩選帳號，故獨立連線憑證限平台後端保管。部署前核對 WS 的 `deck_list.author_uid`、`is_online` 與 `is_public`，確認新增函式未授權給公開牌組角色。
- 反向代理保留原始 Host、Origin 和 Authorization，允許 OPTIONS。請勿快取登入、交換和列表回應，避免記錄授權標頭、請求內文或查詢字串。

## 隔離驗收

執行 `npm test` 檢查伺服器與 PGlite 權限，`npm run test:browser` 檢查平台既有頁面。跨專案驗收需本機 Chrome、OpenSSL 及使用 parity 測試設定建置的 BottleNekoV3。建置本專案後執行 `BN_V3_DIR=/path/to/BottleNekoV3 node tests/popup-browser.mjs`。此流程在空白記憶體資料庫建立獨立的開發者、管理員與訪客瀏覽器工作階段。測試從公開表單送件，經管理員核准和一次性領取，於開發者管理自助登記來源，再將文件複製出的 HTML 當作另一網站，檢查取消、授權、分頁扣額、管理台紀錄及撤銷。可用 `VISUAL_DIR` 指定截圖目錄。瀏覽器網路限制在本機，郵件使用實際範本與記憶體收件匣，管理員使用測試密碼，Firebase 身分及 WS 回應均為模擬資料。正式 Gmail 投遞、Google、Apple 和實際資料仍需另行驗收。

## 用自己的帳號在本機測試

`npm run sdk:local` 會在本機啟動 [純 JavaScript 測試頁](http://localhost:4380/)、主站登入頁（4381）和授權服務（4174）。請用 `localhost` 開啟，三者只監聽本機迴圈位址。測試頁只使用 `BottleNeko.login()` 與 `getMyDecks()`，檔案在 `tools/sdk-local/`，不會發布到正式網站。

若想查看開發者實際複製出的網頁，請開啟[文件中的完整範例](http://localhost:4380/example)。這一頁使用相同的 HTML 產生函式，改用本機的 SDK 網址與公開 clientId。授權成功即顯示牌組，不會顯示 token。本機服務每次啟動會重新建立測試應用，先前的本機 token 會失效。

第一次執行會從相鄰的 `Bottle-Neko-V2.2-Refactor/BottleNekoV3` 建置獨立副本，需有該專案的依賴及 Firebase Web 設定。可透過 `BN_V3_DIR` 指定其他主站原始碼目錄。主站變更後，先停止本機測試，再執行 `npm run sdk:build-login` 重新建置並重啟測試。此模式不需要正式平台的應用 token、私鑰或資料庫連線。

1. 按「使用貓罐子登入」，在主站視窗用自己的帳號登入。選擇同意後才會讀取該帳號的 WS 牌組。
2. 彈窗關閉後，測試頁會顯示完整的本機 access token，最長有效 15 分鐘。請勿將畫面或憑證分享給他人。
3. 按「取得我的牌組」，核對公開和私人數量。此處使用既有 WS 服務的 `/decks/mine` 資料，僅在記憶體保留同意時的牌組摘要。重新授權可更新列表。此測試未經正式的 PostgreSQL 帳號查詢函式。
4. 「清除資料」會清空本頁，剪貼簿、Firebase 工作階段及已簽發的授權仍可能有效。可從[本機授權管理](http://localhost:4381/developer/authorize)撤銷授權。測試完成後關閉私人瀏覽視窗，並停止本機服務以清除記憶體中的授權和摘要。

需要自動驗收時，在本機服務啟動後另開終端執行 `node tests/sdk-local-browser.mjs`。這項檢查使用獨立的模擬身分和 WS 資料，無須真人登入。
