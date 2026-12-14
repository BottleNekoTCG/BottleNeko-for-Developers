export const changelogPath = '/changelog'
export const changelogMarkdownPath = '/changelog.md'

export const apiReleases = [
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
