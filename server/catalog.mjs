import { operationPath } from '../shared/operation-path.mjs'
import { accountDeckPath, deckScope, oidcPaths, oidcScope } from '../shared/oidc.mjs'

const publicDeckBase = '/api/ws/decks/{code}'
export const developerApiVersion = '2.7.1'
export const defaultIssuerOrigin = 'https://auth.bottleneko.app'
export const deckFormats = ['json', 'txt', 'card']
export const txtOptionNote = 'group、en、rare 僅於 format=txt 時生效。'
export const batchDeckLimit = 10
export const deckCodePattern = '^[A-Za-z0-9_-]{1,100}$'
const deckCode = {
  in: 'path', name: 'code', required: true,
  description: '原始 WS 牌組網址 /ws/deck/ 後面的牌組碼，長度 1–100 個字元。',
  schema: { type: 'string', pattern: deckCodePattern, maxLength: 100 },
}

const responses = [
  { code: 400, label: 'INVALID_REQUEST', description: '牌組碼、數量或輸出參數錯誤。' },
  { code: 401, label: 'INVALID_TOKEN', description: '請確認 token 有效、尚未過期，且已啟用。' },
  { code: 404, label: 'DECK_NOT_FOUND', description: '非公開、已刪除、已下架或查無的牌組一律回傳此狀態。' },
  { code: 429, label: 'RATE_LIMITED', description: '已達分鐘或每日配額，請在 Retry-After 指定的秒數後再試。' },
  { code: 503, label: 'SERVICE_UNAVAILABLE', description: '牌組來源暫時無法使用。請稍後再試。' },
]

const exampleCards = [{ cardId: 'DAL/W79-001', quantity: 2 }, { cardId: 'DAL/W79-002', quantity: 1 }]
const exampleSummary = {
  code: 'DEMO2026', title: '示範牌組', description: 'BottleNeko 開發者測試牌組。',
}

const codeField = { type: 'string' }
const nullableText = { type: ['string', 'null'] }
const nullableInteger = { type: ['integer', 'null'] }
const textArray = { type: 'array', items: { type: 'string' } }
const cardsField = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['cardId', 'quantity'],
    properties: { cardId: { type: 'string' }, quantity: { type: 'integer', minimum: 1 } },
  },
}

function deckSchema(properties) {
  return { type: 'object', additionalProperties: false, required: Object.keys(properties), properties }
}

const models = {}
models.PublicDeck = deckSchema({
  name: nullableText,
  code: codeField,
  cards: {
    type: 'array',
    items: deckSchema({
      id: codeField, title: nullableText,
      type: { ...nullableText, description: '類型' },
      color: { ...nullableText, description: '顏色' },
      level: { ...nullableInteger, description: '等級' },
      cost: { ...nullableInteger, description: '費用' },
      attack: { ...nullableInteger, description: '攻擊力' },
      soul: { ...nullableInteger, description: '魂傷' },
      rare: { ...nullableText, description: '稀有度' },
      trigger: { ...textArray, description: '判定圖示，保留順序和重複圖示' },
      feature: { ...textArray, description: '特徵' },
      effect: nullableText,
    }),
  },
  author: { ...deckSchema({ name: nullableText, head: nullableText }), type: ['object', 'null'] },
  title: nullableText,
  description: nullableText,
})
models.DeckCardList = deckSchema({ code: codeField, title: nullableText, cards: cardsField })
const deckJsonSchema = {
  oneOf: [{ $ref: '#/components/schemas/PublicDeck' }, { $ref: '#/components/schemas/DeckCardList' }],
}
models.DeckBatch = {
  type: 'array', items: { oneOf: [
    deckSchema({ code: { type: 'string' }, status: { const: 200 }, deck: deckJsonSchema }),
    deckSchema({ code: { type: 'string' }, status: { const: 200 }, txt: { type: 'string' } }),
    deckSchema({ code: { type: 'string' }, status: { enum: [404, 503] }, error: deckSchema({ code: { type: 'string' }, message: { type: 'string' } }) }),
  ] },
}
const examplePublicDeck = {
  ...exampleSummary, name: exampleSummary.title, author: { name: '示範作者', head: null },
  cards: ['DAL/W79-001', 'DAL/W79-001', 'DAL/W79-002'].map((id) => ({
    id, title: '示範卡 ' + id, type: 'キャラ', color: 'Y', level: 0, cost: 0, attack: 1500, soul: 1,
    rare: 'C', trigger: ['soul'], feature: ['示範特徵'], effect: '示範效果',
  })),
}
const txtExample = 'DAL/W79-001\nDAL/W79-001\nDAL/W79-002'
const cardExample = { code: exampleSummary.code, title: exampleSummary.title, cards: exampleCards }
const batchCardExample = [{ code: cardExample.code, status: 200, deck: cardExample }]
const batchTxtExample = [{ code: exampleSummary.code, status: 200, txt: txtExample }]
export const batchBodySchema = deckSchema({
  codes: { type: 'array', items: deckCode.schema, minItems: 1, maxItems: batchDeckLimit },
})
const dateTime = { type: 'string', format: 'date-time' }
const countField = { type: 'integer', minimum: 0 }
const usageWindow = deckSchema({ limit: countField, used: countField, remaining: countField, resetsAt: dateTime })
models.TokenUsage = deckSchema({
  token: deckSchema({
    label: { type: 'string' }, prefix: { type: 'string' }, status: { type: 'string', const: 'active' }, scopes: { type: 'array', items: { type: 'string' } },
    expiresAt: { ...dateTime, type: ['string', 'null'] },
  }),
  limits: deckSchema({ perMinute: usageWindow, perDay: usageWindow }),
  checkedAt: dateTime,
})

export const publicDeckOperations = [
  {
    id: 'queryWsDeck', tool: 'query_ws_deck', scope: 'ws.decks.query', name: '查詢牌組', method: 'GET', path: publicDeckBase,
    model: 'PublicDeck', example: examplePublicDeck,
    description: '以牌組代碼查詢一副 WS 公開牌組。json 回傳牌組名稱、代碼、卡片、作者、標題與描述。txt 採主站「卡片 TXT」格式。card 回傳牌組代碼、名稱、完整卡片 ID 和張數。',
  },
  {
    id: 'queryWsDecks', tool: 'query_ws_decks', scope: 'ws.decks.batch', name: '查詢多組牌組', method: 'POST', path: '/api/ws/decks/batch',
    model: 'DeckBatch', body: batchBodySchema, example: [{ code: 'DEMO2026', status: 200, deck: examplePublicDeck }],
    description: '每次可輸入 1–10 組牌組碼，依輸入順序回傳陣列並保留重複項。各項獨立回傳狀態，查無牌組時該項為 404，來源暫時無法使用時該項為 503。json 和 card 的資料位於 deck 欄位，txt 的文字位於 txt 欄位。',
  },
]
export const deckScopes = publicDeckOperations.map(({ scope }) => scope)

export const usageOperation = {
  id: 'getTokenUsage', tool: 'get_token_usage', name: '目前 token 用量與限制', path: '/api/token/usage', method: 'GET', model: 'TokenUsage',
  description: '查詢目前 token 的權限、到期日，以及本分鐘和當日的上限、已用次數、剩餘次數與重置時間。此查詢免扣牌組 API 配額。',
  example: {
    token: { label: '牌組匯入', prefix: 'bn_live_EXAMPLE', status: 'active', scopes: deckScopes, expiresAt: null },
    limits: {
      perMinute: { limit: 30, used: 2, remaining: 28, resetsAt: '2026-12-12T08:01:00.000Z' },
      perDay: { limit: 1000, used: 5, remaining: 995, resetsAt: '2026-12-13T00:00:00.000Z' },
    },
    checkedAt: '2026-12-12T08:00:30.000Z',
  },
}

export const apiOperations = [...publicDeckOperations, usageOperation]

function parameters(operation, mode) {
  if (!operation.scope) return []
  const path = operation.body ? [] : [{ ...deckCode, example: mode === 'test' ? 'DEMO2026' : 'DECK_CODE' }]
  return [
    ...path,
    { in: 'query', name: 'format', required: false, description: '預設 json，卡片回傳 ID、標題、類型、顏色、等級、費用、攻擊力、魂傷、稀有度、判定圖示、特徵與效果。txt 採主站「卡片 TXT」格式。card 回傳精簡卡片清單及合計張數。' + txtOptionNote, schema: { type: 'string', enum: deckFormats, default: 'json' } },
    ...[
      ['group', '合併相同卡號，輸出「卡號 張數」。'],
      ['rare', '去除卡號結尾的英文字母稀有度。'],
      ['en', '轉換為主站的英文卡號樣式，例如 -001 轉為 -E001。'],
    ].map(([name, description]) => ({ in: 'query', name, required: false, description: '僅於 format=txt 時生效。' + description, schema: { type: 'boolean', default: false } })),
  ]
}

function operationResponses(operation) {
  const errors = operation.scope ? responses.filter(({ code }) => !operation.body || code !== 404)
    : responses.filter(({ code }) => code === 401 || code === 503)
  return [{ code: 200, label: '成功', description: operation.description }, ...errors]
}

export function documentCatalog(access, origin, mode, issuer, popupEnabled) {
  return {
    label: access.label, minuteLimit: access.minuteLimit, dayLimit: access.dayLimit, expiresAt: access.expiresAt, origin,
    popupEnabled, oauthPopupClientId: access.oauthPopupClientId, oauthPopupOrigin: access.oauthPopupOrigin,
    oauthClientId: access.oauthClientId, oauthRedirectUri: access.oauthRedirectUri, issuer,
    operations: apiOperations.map((operation) => ({
      id: operation.id, name: operation.name, path: operation.path, method: operation.method, charged: Boolean(operation.scope),
      description: operation.description, parameters: parameters(operation, mode), sample: operation.example,
      ...(operation.body ? { body: { codes: [mode === 'test' ? 'DEMO2026' : 'DECK_CODE'] }, batchLimit: batchDeckLimit } : {}),
      ...(operation.scope ? {
        txtSample: operation.body ? batchTxtExample : txtExample,
        cardSample: operation.body ? batchCardExample : cardExample,
      } : {}),
      responses: operationResponses(operation),
      curl: [
        'curl --fail-with-body \\',
        '  -H "Authorization: Bearer $BOTTLENEKO_TOKEN" \\',
        ...(operation.body ? ['  -H "Content-Type: application/json" \\', `  -d '${JSON.stringify({ codes: [mode === 'test' ? 'DEMO2026' : 'DECK_CODE'] })}' \\`] : []),
        `  "${origin}${operationPath(operation.path, { code: mode === 'test' ? 'DEMO2026' : 'DECK_CODE' })}"`,
      ].join('\n'),
    })),
  }
}

export function openApi(origin, mode, issuer = defaultIssuerOrigin) {
  const paths = {}
  const schemas = {
    Error: {
      type: 'object', required: ['error'],
      properties: { error: { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' } } } },
    },
  }
  for (const operation of apiOperations) {
    schemas[operation.model] = models[operation.model]
    if (operation.scope) schemas.DeckCardList = models.DeckCardList
    if (operation.body) schemas.PublicDeck = models.PublicDeck
    const jsonResponse = {
      schema: operation.scope && !operation.body ? deckJsonSchema : { $ref: `#/components/schemas/${operation.model}` },
      ...(operation.scope ? { examples: {
        json: { value: operation.example },
        card: { value: operation.body ? batchCardExample : cardExample },
        ...(operation.body ? { txt: { value: batchTxtExample } } : {}),
      } } : { example: operation.example }),
    }
    paths[operation.path] = {
      [operation.method.toLowerCase()]: {
        operationId: operation.id, summary: operation.name, description: operation.description,
        security: [{ Token: [] }], parameters: parameters(operation, mode),
        ...(operation.body ? { requestBody: { required: true, content: { 'application/json': { schema: operation.body } } } } : {}),
        responses: Object.fromEntries(operationResponses(operation).map(({ code, label, description }) => [code, {
          description,
          ...(code === 429 ? { headers: { 'Retry-After': { schema: { type: 'integer' }, description: '距離可再次呼叫的秒數' } } } : {}),
          content: {
            'application/json': code === 200
              ? jsonResponse
              : { schema: { $ref: '#/components/schemas/Error' }, example: { error: { code: label, message: description } } },
            ...(code === 200 && operation.scope && !operation.body ? { 'text/plain': { schema: { type: 'string' }, example: txtExample } } : {}),
          },
        }])),
      },
    }
  }
  const oauthServers = [{ url: issuer }]
  const fields = {
    response_type: { const: 'code' }, client_id: { type: 'string', format: 'uuid' },
    redirect_uri: { type: 'string', format: 'uri' }, scope: { enum: [oidcScope, deckScope] },
    state: { type: 'string', minLength: 20, maxLength: 256 },
    nonce: { type: 'string', minLength: 16, maxLength: 256 },
    code_challenge: { type: 'string', minLength: 43, maxLength: 43 }, code_challenge_method: { const: 'S256' },
  }
  paths[oidcPaths.discovery] = { get: {
    servers: oauthServers, operationId: 'openIdDiscovery', summary: '貓罐子登入的 OpenID Connect 設定',
    responses: { 200: { description: 'OpenID Connect Discovery metadata' } },
  } }
  paths[oidcPaths.jwks] = { get: {
    servers: oauthServers, operationId: 'openIdSigningKeys', summary: 'ID token 驗證公鑰',
    responses: { 200: { description: 'JSON Web Key Set' } },
  } }
  paths[oidcPaths.authorize] = { get: {
    servers: oauthServers, operationId: 'authorizeBottleNekoSignIn', summary: '前往貓罐子登入與授權',
    description: '後端登入使用 openid 與 query。SDK 使用 decks.read 與 web_message，redirect_uri 必須為該 SDK client_id 登記的 HTTPS 來源。',
    parameters: [
      ...Object.entries(fields).map(([name, schema]) => ({ name, schema, in: 'query', required: true })),
      { name: 'response_mode', schema: { enum: ['query', 'web_message'] }, in: 'query', required: false },
    ],
    responses: { 302: { description: '前往主站登入與授權畫面' }, 400: { description: '請求與應用登記資料不符' }, 429: { description: '操作次數過多' } },
  } }
  const exchangeSchema = deckSchema({
    grant_type: { const: 'authorization_code' }, redirect_uri: fields.redirect_uri,
    code: { type: 'string', minLength: 43, maxLength: 43 }, code_verifier: { type: 'string', minLength: 43, maxLength: 128 },
  })
  const tokenFields = {
    access_token: { type: 'string' }, token_type: { const: 'Bearer' }, expires_in: { type: 'integer', minimum: 1, maximum: 900 },
  }
  paths[oidcPaths.token] = { post: {
    servers: oauthServers, operationId: 'exchangeBottleNekoSignInCode', summary: '使用授權碼與 PKCE 交換 token',
    description: '後端以 HTTP Basic 驗證。SDK 需傳送已登記的 Origin、client_id 和相同的 redirect_uri，不使用應用密鑰，僅取得牌組列表的 access token。',
    security: [{ ClientSecret: [] }, {}],
    requestBody: { required: true, content: { 'application/x-www-form-urlencoded': { schema: { ...exchangeSchema, properties: { ...exchangeSchema.properties, client_id: fields.client_id } } } } },
    responses: {
      200: { description: '登入完成', content: { 'application/json': { schema: { oneOf: [
        deckSchema({ ...tokenFields, scope: { const: oidcScope }, id_token: { type: 'string' } }),
        deckSchema({ ...tokenFields, scope: { const: deckScope } }),
      ] } } } },
      403: { description: '網站來源未登記' },
      400: { description: '授權碼或 PKCE 驗證失敗' }, 401: { description: '應用憑證無效' },
      429: { description: '操作次數過多' },
    },
  } }
  paths['/oauth/popup/{id}'] = { get: {
    servers: oauthServers, operationId: 'checkPopupClient', summary: 'SDK 確認目前網站來源已核准',
    parameters: [{ in: 'path', name: 'id', required: true, schema: fields.client_id }],
    responses: { 204: { description: '允許登入' }, 403: { description: '未登記的網站或應用' }, 429: { description: '操作次數過多' } },
  } }
  paths['/sdk.js'] = { get: {
    operationId: 'browserSdk', summary: '載入貓罐子登入 SDK',
    responses: { 200: { description: '瀏覽器 JavaScript', content: { 'text/javascript': { schema: { type: 'string' } } } },
      404: { description: '此環境未開放 SDK' } },
  } }
  paths[accountDeckPath] = { get: {
    operationId: 'getMyDecks', summary: '取得授權帳號的 WS 牌組列表',
    description: '僅限 decks.read，按建立序號倒序，包含私人牌組，排除已刪除和下架牌組。每頁計 1 次應用配額。',
    security: [{ AccountAccess: [] }],
    parameters: [
      { in: 'query', name: 'limit', schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
      { in: 'query', name: 'cursor', description: '同一 access token 所得的 nextCursor', schema: { type: 'string', maxLength: 128 } },
    ],
    responses: {
      200: { description: '授權範圍內的牌組摘要', content: { 'application/json': { schema: deckSchema({
        decks: { type: 'array', maxItems: 100, items: deckSchema({
          code: nullableText, title: nullableText, visibility: { enum: ['public', 'private'] }, updatedAt: { type: 'string', format: 'date-time' },
        }) },
        nextCursor: nullableText,
      }) } } },
      400: { description: '分頁參數無效' }, 401: { description: '個人牌組授權無效、過期或已撤銷' },
      403: { description: '未登記的網站來源' }, 404: { description: '此環境未開放 SDK' },
      429: { description: '已達應用用量上限', headers: { 'Retry-After': { schema: { type: 'integer' } } } },
      503: { description: '牌組來源暫時無法使用' },
    },
  } }
  const sdkFields = {
    oauthPopupOrigin: { type: 'string', format: 'uri' },
    oauthPopupClientId: { type: 'string', format: 'uuid' },
  }
  paths['/api/developer'] = { get: {
    operationId: 'getDeveloperApplication', summary: '查看目前應用的開發者管理資訊與登入狀態',
    security: [{ Token: [] }],
    responses: {
      200: { description: '此 token 的應用設定與用量，不扣牌組配額', content: { 'application/json': { schema: {
        type: 'object', required: ['label', 'minuteLimit', 'dayLimit', 'expiresAt', 'usage', 'popupEnabled', 'popupRegistration'],
        properties: {
          label: { type: 'string' }, minuteLimit: countField, dayLimit: countField,
          expiresAt: { type: ['integer', 'null'], description: 'Unix 毫秒，無到期日為 null' },
          usage: { $ref: '#/components/schemas/TokenUsage' }, popupEnabled: { type: 'boolean' },
          popupRegistration: { enum: ['available', 'active', 'locked', 'disabled'] }, ...sdkFields,
        },
      } } } },
      401: { description: '應用 token 無效或已停用' },
    },
  } }
  paths['/api/developer/sdk'] = { post: {
    operationId: 'registerDeveloperSdk', summary: '開發者管理頁首次登記登入網站',
    description: '僅限平台同來源操作。首次登記即啟用，同一來源重送沿用 clientId。變更網站須聯絡管理員。不扣牌組配額。',
    security: [{ Token: [] }],
    parameters: [{ in: 'header', name: 'Origin', required: true, schema: { type: 'string', format: 'uri' }, description: '開發者平台來源' }],
    requestBody: { required: true, content: { 'application/json': { schema: deckSchema({
      origin: { type: 'string', format: 'uri', maxLength: 500, description: '完整 HTTPS 來源，不含帳密、路徑、尾斜線、參數、片段或萬用字元' },
    }) } } },
    responses: {
      200: { description: '已開通', content: { 'application/json': { schema: deckSchema({ popupRegistration: { const: 'active' }, ...sdkFields }) } } },
      400: { description: '網站來源格式不符' }, 401: { description: '應用 token 無效或已停用' },
      403: { description: '非平台來源或已由管理員停用' }, 404: { description: '環境未開放 SDK' },
      409: { description: '已登記其他網站' },
      429: { description: '每個應用每 15 分鐘最多 10 次登記請求', headers: { 'Retry-After': { schema: { type: 'integer' } } } },
    },
  } }
  return {
    openapi: '3.1.0', info: { title: 'BottleNeko Developer API', version: developerApiVersion }, servers: [{ url: origin }], paths,
    components: {
      securitySchemes: {
        Token: { type: 'http', scheme: 'bearer', bearerFormat: 'BottleNeko application token' },
        AccountAccess: { type: 'http', scheme: 'bearer', bearerFormat: 'BottleNeko decks.read user access token' },
        ClientSecret: { type: 'http', scheme: 'basic', description: 'Username 為 client_id，password 為應用 token' },
      },
      schemas,
    },
  }
}
