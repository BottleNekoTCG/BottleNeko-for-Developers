# 用貓罐子登入，顯示我的 WS 牌組

[查看單檔原始碼](./index.html) · [下載原始 HTML](https://raw.githubusercontent.com/BottleNekoTCG/BottleNeko-for-Developers/main/examples/bottleneko-login/index.html) · [瀏覽器 SDK 教學](https://developers.bottleneko.app/docs#bottleneko-sdk) · [個人牌組 API](https://developers.bottleneko.app/docs#my-decks)

## 先試看畫面

1. 開啟上方「下載原始 HTML」，將原始碼另存為 `index.html`。只需要這一個檔案，無須安裝套件或啟動開發者平台。
2. 用瀏覽器開啟檔案，按「載入示範牌組」。畫面會列出一副公開和一副私人牌組，兩者都是虛構資料。按「清除列表」即可重試。

預設模式可離線使用，不會載入 SDK、發出 API 請求或消耗配額。

## 接上自己的網站

1. [申請 API](https://developers.bottleneko.app/apply) 並等待核准。取得開發者 token 後，進入[開發者管理](https://developers.bottleneko.app/developer)。
2. 在「貓罐子登入」登記你控制的 HTTPS 網站來源。例如網頁放在 `https://shop.example.com/demo/index.html`，來源就填 `https://shop.example.com`。已有登記時，請直接使用該來源下的測試路徑。每個應用只能登記一個來源，變更需聯絡管理員。
3. 按「複製 clientId」，用這個公開的 SDK 識別碼取代 `index.html` 內唯一的 `YOUR_SDK_CLIENT_ID`。請勿填入開發者 token、使用者 access token 或後端 OIDC 憑證。
4. 將檔案放到已登記的網站，從 HTTPS 網址開啟。按「使用貓罐子登入」，在貓罐子視窗核對應用、來源、帳號及權限，再按「同意並繼續」。
5. 視窗關閉後會顯示帳號的公開和私人 WS 牌組摘要。可再試一次「取消」，確認沒有讀取牌組。

實際登入需要已登記的 HTTPS 來源。直接開啟本機檔案或從一般 HTTP 伺服器執行，只能使用未修改的離線示範。詳見[本機開發](https://developers.bottleneko.app/docs#local)。網站教學需以開發者 token 開啟。

## 登入按鈕做了什麼

網頁載入 [BottleNeko JavaScript SDK](https://developers.bottleneko.app/sdk.js) 後，在使用者的按鈕點擊事件內執行以下程式。完整的取消、到期與錯誤處理請看 [index.html](./index.html)。

```js
const bn = new BottleNeko({ clientId })
await bn.login()
const decks = await bn.getMyDecks()
```

- `login()` 會開啟授權視窗，要求 `decks.read`。範例只讀取有效秒數，讓 SDK 在記憶體內處理短效憑證。
- `getMyDecks()` 使用同一個 SDK 實例呼叫 `GET /api/ws/me/decks`，自動讀完各頁。真實請求每頁扣 1 次應用配額。
- 清除列表只清除目前頁面的顯示，不會登出貓罐子或撤銷授權。離開頁面或授權到期時也會清除結果。請勿將憑證或私人牌組寫入日誌、網址、瀏覽器儲存空間或 GitHub。

## 常見問題

| 畫面 | 處理方式 |
| --- | --- |
| 只看到「載入示範牌組」 | 確認已換上公開 clientId，並重新開啟部署後的檔案。 |
| 網站來源不符 | 核對瀏覽器的 `location.origin` 和管理頁登記的協定、主機及連接埠。 |
| 沒有登入視窗 | 允許目前網站開啟彈出式視窗，再按一次登入。 |
| 已登入但沒有牌組 | 確認授權的帳號有尚未刪除的 WS 牌組。 |

需要協助可使用[回饋表單](https://developers.bottleneko.app/feedback)。回饋會送往 GitHub，請只附上已去識別的操作步驟與錯誤訊息。
