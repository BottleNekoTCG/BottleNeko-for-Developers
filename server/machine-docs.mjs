import { languageLinks } from './site-locale.mjs'
import { translate } from '../shared/i18n.mjs'
import { apiOperations, defaultIssuerOrigin, publicDeckOperations, txtOptionNote, usageOperation } from './catalog.mjs'
import { apiReleases, changelogMarkdownPath, changelogPath } from '../shared/api-changelog.mjs'

const serviceSummary = 'BottleNeko 提供已上架 WS 公開牌組的唯讀查詢 API，支援 JSON、卡片 TXT 和精簡卡片清單。開發者提出申請並經核准後，以自己的 token 取得授權。'
const bootstrapText = '支援自訂 Bearer 標頭的 MCP 用戶端可連線到 /mcp。連線後可呼叫 get_developer_guide 讀取最新文件，或讀取 MCP 資源 developer-guide。'
const discoveryLinks = [
  { path: '/docs/ai', name: '公開 AI 串接指南', note: '可直接讀取的入門說明。' },
  { path: '/docs', name: 'API 文件', note: '輸入開發者 token 後查看最新版 API。' },
  { path: changelogMarkdownPath, name: 'API 版本紀錄', note: '公開的版本變更與串接調整說明。' },
  { path: '/api/docs/guide.md', name: 'Markdown 串接指南', note: '使用 Authorization: Bearer <TOKEN>。' },
  { path: '/api/docs/openapi.json', name: 'OpenAPI JSON', note: '使用同一把 Bearer token。' },
  { path: '/mcp', name: 'MCP 入口', note: 'Streamable HTTP，使用同一把 Bearer token。' },
]

export function publicAiIndex(origin) {
  return [
    '# BottleNeko 開發者平台',
    '',
    '> ' + serviceSummary,
    '',
    bootstrapText,
    '',
    '## 串接入口',
    '',
    ...discoveryLinks.map(({ path, name, note }) => `- [${name}](${origin}${path}) · ${note}`),
    `- [API 發現目錄](${origin}/.well-known/api-catalog)`,
    '',
  ].join('\n')
}

export function discoveryHeaders(origin) {
  return [
    `<${origin}/.well-known/api-catalog>; rel="api-catalog"; type="application/linkset+json"`,
    `<${origin}/docs/ai>; rel="service-doc"; type="text/html"`,
    `<${origin}/llms.txt>; rel="alternate"; type="text/plain"`,
  ].join(', ')
}

export function publicApiCatalog(origin) {
  return { linkset: [{
    anchor: origin + '/',
    'service-doc': [{ href: origin + '/docs/ai', type: 'text/html' }],
    'service-desc': [
      { href: origin + '/api/docs/openapi.json', type: 'application/json' },
      { href: origin + '/api/docs/guide.md', type: 'text/markdown' },
    ],
    'service-meta': [
      { href: origin + '/llms.txt', type: 'text/plain' },
      { href: origin + changelogMarkdownPath, type: 'text/markdown' },
    ],
  }] }
}

export function publicAiPage(head, locale = 'zh-Hant') {
  const t = text => translate(locale, text)
  const rows = discoveryLinks.filter(({ path }) => path !== '/docs/ai').map(({path, name, note}) => (
    `<li><a href="${path}">${t(name)}</a><span>${t(note).replaceAll('<TOKEN>', '&lt;TOKEN&gt;')}</span></li>`
  )).join('\n')
  return `<!doctype html>
<html lang="${locale}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#ffffff">
  ${head}
  <link rel="api-catalog" href="/.well-known/api-catalog" type="application/linkset+json">
  <link rel="alternate" href="/llms.txt" type="text/plain" title="${t('純文字串接導覽')}">
  <style>
    body { margin: 0; background: #f8f7fb; color: #201a2b; font: 16px/1.7 system-ui, sans-serif; }
    main { overflow-wrap: anywhere; max-width: 46rem; padding: 1.5rem max(1rem, env(safe-area-inset-right)) max(1.5rem, env(safe-area-inset-bottom)) max(1rem, env(safe-area-inset-left)); margin: auto; }
    nav { position: sticky; top: 0; padding: env(safe-area-inset-top) max(1rem, env(safe-area-inset-right)) 0 max(1rem, env(safe-area-inset-left)); border-bottom: 1px solid #e8e3ef; background: #ffffff; }
    .languages { display:flex; gap:1rem; max-width:46rem; margin:auto; }
    .languages a { min-height:44px; margin:0; font-size:.9rem; }
    .languages [aria-current] { text-decoration:underline; }
    nav a { display: flex; align-items: center; gap: .65rem; font-weight: 700; max-width: 46rem; min-height: 62px; margin: auto; text-decoration: none; }
    @media (prefers-color-scheme: dark) { nav img { filter: hue-rotate(24deg) saturate(1.12); } }
    h1, h2 { line-height: 1.25; }
    a { color: #4e2b9f; text-underline-offset: .16em; }
    ul { list-style: none; padding: 0; }
    li { background: #fff; border: 1px solid #e8e3ef; border-radius: .65rem; padding: .7rem 1rem; margin-bottom: .65rem; }
    li a { font-weight: 650; }
    li span { display: block; color: #595266; }
  </style>
</head>
<body>
<nav aria-label="${t('導覽')}"><a href="/"><img src="/pwa/icon-192.png" alt="" width="40" height="40">${t('BottleNeko 開發者平台')}</a>${languageLinks(locale)}</nav>
<main>
  <h1>${t('AI 串接指南')}</h1>
  <p>${t(serviceSummary)}</p>
  <h2>${t('使用 MCP')}</h2>
  <p>${t(bootstrapText)}</p>
  <h2>${t('文件入口')}</h2>
  <ul>
    ${rows}
    <li><a href="/llms.txt">${t('純文字串接導覽')}</a><span>${t('適合直接由 AI 或程式讀取。')}</span></li>
  </ul>
</main></body>
</html>`
}

export function machineGuide(origin, issuer = defaultIssuerOrigin) {
  return [
    '# BottleNeko 開發者 API 與 MCP',
    '',
    '## 牌組查詢',
    '',
    ...publicDeckOperations.map(({ name, path, method, description }) => `- \`${method} ${origin}${path}\` · ${name}。${description}`),
    '- 牌組原始網址可由 `https://bottleneko.app/ws/deck/{code}` 組成。',
    '',
    '## SPEC 文件',
    '',
    '新串接使用固定的 `/api/` 路徑。既有應用可沿用原網址與 token。版本號只供辨識發布內容。',
    '',
    `[OpenAPI 3.1 JSON 規格](${origin}/api/docs/openapi.json)`,
    `[API 版本紀錄](${origin}${changelogMarkdownPath})`,
    '',
    '- 兩種牌組查詢皆支援 `format=json`、`format=txt`、`format=card`。' + txtOptionNote,
    '- `json` 回傳 `name`、`code`、`cards`、`author`、`title`、`description`。`name` 與 `title` 都取自 WS 牌組名稱，`author` 提供公開名稱和頭像。卡片保留原順序及重複項，每張含 `id`、`title`、`type`、`color`、`level`、`cost`、`attack`、`soul`（魂傷）、`rare`、`trigger`（判定圖示）、`feature`（特徵）及 `effect`。',
    '- `card` 回傳 `code`、`title`、`cards`。每筆卡片含 `cardId` 和 `quantity`，同一完整卡片 ID 合計張數。批次查詢的成功資料位於各項的 `deck` 欄位。',
    '',
    '## Token 驗證',
    '',
    '使用 `Authorization: Bearer <TOKEN>` 驗證每次請求。請在開發者後端或 MCP 用戶端的密鑰設定保存 token。',
    '',
    '## 瀏覽器 SDK 與我的牌組',
    '',
    '- 瀏覽器 SDK 為選用功能。請在已登記的 HTTPS 網站使用 oauthPopupClientId。網站設定由開發者在 /developer 管理，請勿代替使用者啟用。popupEnabled 為 false 時，此環境未開放 SDK。',
    `- 載入 \`${origin}/sdk.js\`，建立 \`const bn = new BottleNeko({ clientId })\`。在使用者點擊時執行 \`await bn.login()\`，再呼叫 \`await bn.getMyDecks()\` 自動逐頁取得陣列。`,
    `- \`GET ${origin}/api/ws/me/decks\` 僅限使用者的 decks.read Bearer token。回傳本人未刪除的公開及私人 WS 牌組摘要。limit 預設 50，最多 100，使用 nextCursor 作為下頁 cursor，直到 null。每頁計一次應用配額。`,
    '- 授權最長 15 分鐘，使用者可在主站撤銷。禁止在前端放置應用 token，勿將使用者 token 或私人列表寫入日誌、提示詞或 MCP 工具。公開牌組查詢與 MCP 無法存取個人牌組列表。',
    '',
    '## 使用貓罐子登入（後端身分辨識）',
    '',
    `- 發行者 \`${issuer}\`。由 \`/.well-known/openid-configuration\` 取得登入、token 和公鑰端點。`,
    '- 先登記應用回呼網址，再以 `scope=openid`、`state`、`nonce` 和 PKCE S256 從你的網站發起登入。使用者在貓罐子主站完成既有登入及同意。',
    '- 後端核對並消耗回呼的 `state`，透過 `client_secret_basic` 換取 token。帳號填 `client_id`，密碼填應用 token。',
    '- 驗證 ID token 的簽章、發行者、受眾、有效期限與 `nonce`。以 `iss` 和 `sub` 辨識使用者，再建立網站工作階段。Access token 最長有效 15 分鐘。',
    '',
    '## 用量與限制',
    '',
    `- \`${usageOperation.method} ${origin}${usageOperation.path}\` · ${usageOperation.description}`,
    '- 查詢配額會回傳上限、已用、剩餘與重置時間。時間為 ISO 8601 UTC，日配額從 UTC 00:00（台灣時間 08:00）開始。',
    '- REST 與 MCP 共用同一把 token 的分鐘與每日配額。多副查詢依輸入的牌組數量扣配額。查詢用量及 MCP 工具清單免扣牌組配額。',
    '- REST 429 請依 Retry-After 等待。MCP 工具超額時讀取 structuredContent.retryAfter，單位為秒。',
    '- 公開牌組查詢中，非公開、已刪除、下架及查無的牌組使用相同的 404。批次中的 404 與 503 只影響各該項目。',
    '',
    '## AI 與 MCP',
    '',
    `- 入口 \`${origin}/mcp\``,
    '- 傳輸 Streamable HTTP，使用 Bearer token。用戶端需支援自行設定 Authorization 標頭。',
    '- 呼叫 `get_developer_guide` 或讀取資源 `developer-guide` 可取得最新版指南。呼叫工具時可傳入 `format: "openapi"` 取得完整 JSON 規格。',
    '- 單副牌組工具使用 code。多副查詢使用 codes 陣列，最多 10 組。牌組碼取自原始 /ws/deck/ 網址的最後一段。',
    ...apiOperations.map(({ tool, description }) => `- \`${tool}\` · ${description}`),
    '',
  ].join('\n')
}

export function machineChangelog(origin) {
  return [
    '# BottleNeko API 版本紀錄',
    '',
    `[網站版本紀錄](${origin}${changelogPath}) · [API 文件](${origin}/docs)`,
    ...apiReleases.flatMap(({ version, date, title, changes, migration }) => [
      '', `## v${version} · ${date}`, '', title, '',
      ...changes.map((change) => '- ' + change),
      ...(migration ? ['', '### 串接調整', '', migration] : []),
    ]),
    '',
  ].join('\n')
}
