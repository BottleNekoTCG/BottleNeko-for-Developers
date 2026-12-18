export const changelogPath = '/changelog'
export const changelogMarkdownPath = '/changelog.md'

export const apiReleases = [
  {
    version: '2.7.1',
    date: '2026-12-18',
    title: '申請人設定應用名稱，換發時沿用',
    changes: [
      '新申請核准後，token 的 label 沿用開發者提交的應用名稱。審核與管理台編輯均保留該名稱。',
      '申請確認信、核准與補發通知會列出應用名稱。成功領取時，平台也會顯示原申請名稱供複製。',
    ],
    migration: '既有 token、名稱及串接方式不變。自助換發時請使用原申請信中的應用名稱，並驗證原聯絡信箱。',
    contractHash: 'f3bf67ba63e4e437424f6375ab89d5af7f2e0cc56f0a486ab1201395098a879f',
  },
  {
    version: '2.7.0',
    date: '2026-12-18',
    title: '統一 REST API 路徑，保留既有串接',
    changes: [
      '牌組、用量、開發者管理及文件的 REST API 統一使用 /api/。OpenAPI、範例、SDK、MCP 與 AI 串接指南同步更新。',
      '既有網址直接處理請求，與新網址共用授權、配額及用量紀錄。請求參數、回應格式、錯誤和扣額方式維持不變。',
    ],
    migration: '已串接的應用無須修改或換發 token。新串接請使用 /api/。SDK 載入網址、MCP 入口和 OAuth 網址維持不變。',
    contractHash: 'f3bf67ba63e4e437424f6375ab89d5af7f2e0cc56f0a486ab1201395098a879f',
  },
  {
    version: '2.6.0',
    date: '2026-12-18',
    title: '開發者可在獨立管理頁選擇啟用貓罐子登入',
    changes: [
      '更新服務條款、API 使用規範及隱私權政策，說明個人牌組授權與撤銷。申請表若提示條款已更新，請重新載入並閱讀後再送出。',
      '新增開發者管理頁 /developer。應用資訊查詢僅回傳目前開發者 token 所屬的應用、用量與瀏覽器 SDK 狀態。',
      '新增 SDK 登記功能。首次登記 HTTPS 網站來源自動產生公開 clientId，重送相同來源沿用原值。變更來源或恢復管理員停用的登入功能須聯絡管理員。',
      '管理頁查詢及登記不扣牌組配額。登記請求限同來源操作，每個應用每 15 分鐘最多 10 次。',
    ],
    migration: '原有 API 和已登記網站可繼續使用。僅需公開牌組的開發者無須操作。首次使用瀏覽器 SDK 請至開發者管理啟用，讀取個人牌組前仍須使用者同意。',
    contractHash: 'e63f083c47dfd7796649246db65ecff104475bb1db9d99b3558caf047904e033',
  },
  {
    version: '2.5.0',
    date: '2026-12-18',
    title: '第三方網站可用彈窗登入並讀取我的牌組',
    changes: [
      '新增 /sdk.js。已登記的網站可使用獨立的公開 clientId 發起主站登入，經使用者同意後取得最長 15 分鐘的 decks.read 授權。',
      '新增個人牌組列表 API，分頁讀取本人未刪除的公開與私人 WS 牌組摘要。每頁扣除該應用 1 次配額。',
      '主站可分開撤銷登入與牌組列表授權。應用停用、換發或來源變更後，舊授權立即失效。',
    ],
    migration: '既有公開牌組及後端 openid 串接維持原用法。使用 SDK 前請登記 HTTPS 網站來源，從文件取得 SDK clientId。不要把應用 token 放入網站程式碼。',
    contractHash: 'fba091befaa7372d5c63414dbbb26b647f093b8bbe58b46ab229039405ea82b9',
  },
  {
    version: '2.4.0',
    date: '2026-12-18',
    title: '開發者網站可串接貓罐子登入',
    changes: [
      '應用可使用 OpenID Connect Authorization Code 與 PKCE S256。使用者沿用貓罐子主站的 Firebase 登入與授權畫面。',
      '獨立發行者提供 Discovery、簽章公鑰、授權及 token 端點。應用後端可驗證 ID token，並取得短效 access token。',
    ],
    migration: '登記 HTTPS 回呼網址後，從應用文件取得 client_id，使用發行者的 Discovery 設定串接 scope=openid。',
    contractHash: 'd576c454e7a053d742fd3d63dc7e28351135fb715c7aaa4b9145bb2abc3b319e',
  },
  {
    version: '2.3.1',
    date: '2026-12-14',
    title: '防止重複申請與補發 token',
    changes: [
      '同一已驗證信箱送出相同應用名稱或網址時，會沿用待審申請或提示目前已有授權。',
      '網站頁尾新增「自助補發 token」。開發者驗證原聯絡信箱後，可透過信中的一次性連結換發。領取新 token 時，舊 token 會失效，並沿用當期用量。',
    ],
    contractHash: '174ca3c5ff17937b02d1d1adb32f28992fe79d7a803f3b9d173e36178d55eb8a',
  },
  {
    version: '2.3.0',
    date: '2026-12-14',
    title: '補齊牌組 JSON 的基本卡片屬性',
    changes: [
      '單副及批次查詢的 JSON 卡片物件補上類型、顏色、等級、費用、攻擊力、魂傷、稀有度及判定圖示。',
      '商用與非商用申請核准後，皆可使用公開牌組 API 的 json、txt 與 card 格式。商用用途須在申請時說明並經書面核准。',
    ],
    migration: '若使用嚴格的 JSON 驗證器，請更新卡片物件的欄位定義，或改用最新版 OpenAPI。',
    contractHash: '174ca3c5ff17937b02d1d1adb32f28992fe79d7a803f3b9d173e36178d55eb8a',
  },
  {
    version: '2.2.0',
    date: '2026-12-14',
    title: '精簡 JSON 與批次查詢結果',
    changes: [
      '牌組 JSON 收斂為名稱、代碼、卡片、公開作者資訊、標題與描述。卡片保留 ID、標題、特徵及效果。',
      '批次查詢保留輸入順序與重複項，各筆獨立回報狀態。非公開、下架、已刪除或查無的牌組統一視為找不到。',
    ],
    migration: '使用舊版完整詳情的串接，請檢查仍有使用的欄位並以新版回應結構為準。',
  },
  {
    version: '2.1.0',
    date: '2026-12-14',
    title: '新增精簡卡片清單格式',
    changes: [
      '單副與批次牌組查詢新增 format=card，回傳牌組代碼、名稱和合計後的完整卡片 ID 與張數。',
      'group、en 和 rare 僅在 format=txt 時生效。',
    ],
  },
]
