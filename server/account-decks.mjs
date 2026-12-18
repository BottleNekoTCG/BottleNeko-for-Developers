import pg from 'pg'
import { z } from 'zod'
import { accountDeckPath } from '../shared/oidc.mjs'
import { hash, tokenVault } from './security.mjs'
import { browserSdk } from './browser-sdk.mjs'

const listQuery = z.object({
  limit: z.string().regex(/^(?:[1-9][0-9]?|100)$/).transform(Number).default(50),
  cursor: z.string().max(128).regex(/^v1\.[\w-]{16}\.[\w-]{22}\.[\w-]+$/).optional(),
}).strict()

export function createAccountReader(connectionString) {
  const pool = new pg.Pool({
    connectionString, max: 3, connectionTimeoutMillis: 2000, statement_timeout: 2500, query_timeout: 3000,
  })
  pool.on('error', () => {})
  return {
    async list(uid, before, count) {
      const { rows } = await pool.query(
        'SELECT id, code, title, visibility, updated_at AS "updatedAt" FROM developer_api.ws_account_decks($1, $2, $3)',
        [uid, before, count],
      )
      return rows
    },
    close: () => pool.end(),
  }
}

export function registerAccountDecks(app, { store, reader, issuer, consentOrigin, origin, mode, error, validate, tokenEncryptionKey, localClient }) {
  const enabled = Boolean(reader && issuer && consentOrigin)
  const sdk = enabled && browserSdk({
    issuer: issuer.origin, consentOrigin, origin,
    localClient: mode === 'test' && localClient === origin && /^http:\/\/localhost:\d+$/.test(origin) ? localClient : undefined,
  })
  const cursors = tokenVault(tokenEncryptionKey)
  const host = new URL(origin).host

  async function platform(request, reply) {
    if (!enabled || request.headers.host?.toLowerCase() !== host) {
      return error(reply, 404, 'NOT_FOUND', '找不到對應的服務。')
    }
  }
  async function cors(request, reply) {
    const source = request.headers.origin
    reply.header('Vary', 'Origin')
    if (source === undefined && request.method === 'GET') return
    if (!store.accounts.allowsOrigin(source)) return error(reply, 403, 'INVALID_ORIGIN', '請使用已登記的網站。')
    reply.header('Access-Control-Allow-Origin', source)
      .header('Access-Control-Expose-Headers', 'Retry-After, X-Daily-Quota-Remaining, X-Request-Id')
  }
  app.get('/sdk.js', { preHandler: platform }, async (_request, reply) => reply
    .type('text/javascript; charset=utf-8').header('Cross-Origin-Resource-Policy', 'cross-origin').send(sdk))
  const preHandler = [platform, cors]
  app.options(accountDeckPath, { preHandler }, async (_request, reply) => reply
    .header('Access-Control-Allow-Methods', 'GET').header('Access-Control-Allow-Headers', 'Authorization').code(204).send())
  app.get(accountDeckPath, { preHandler, exposeHeadRoute: false }, async (request, reply) => {
    reply.header('X-Request-Id', request.id)
    const unauthorized = () => error(reply.header('WWW-Authenticate', 'Bearer'), 401, 'INVALID_TOKEN', '請重新授權讀取牌組列表。')
    const token = /^Bearer (bn_user_(?:test|live)_[\w-]{43})$/i.exec(request.headers.authorization ?? '')?.[1]
    if (!token?.startsWith('bn_user_' + mode + '_')) return unauthorized()
    const input = validate(listQuery, request.query, reply)
    if (!input) return
    const accountHash = hash(token)
    const binding = 'deck-page:' + accountHash
    let before = null
    if (input.cursor) {
      try { before = Number(cursors.open(binding, input.cursor)) }
      catch { return error(reply, 400, 'INVALID_INPUT', '分頁游標無效，請重新查詢。') }
    }
    request.access = store.authorize({
      accountHash, origin: request.headers.origin, requestId: request.id, method: request.method, route: accountDeckPath, charged: 1,
    })
    const decision = request.access
    if (decision.status === 401) return unauthorized()
    reply.header('X-Daily-Quota-Remaining', decision.remaining)
    if (decision.status === 429) {
      reply.header('Retry-After', decision.retryAfter)
      return error(reply, 429, 'RATE_LIMITED', '已達此應用的用量上限。')
    }
    try {
      const rows = await reader.list(decision.uid, before, input.limit + 1)
      if (!store.accounts.decks(accountHash, request.headers.origin)) return unauthorized()
      const decks = rows.slice(0, input.limit).map(({ code, title, visibility, updatedAt }) => ({
        code, title, visibility, updatedAt: new Date(updatedAt).toISOString(),
      }))
      const nextCursor = rows.length > input.limit ? cursors.seal(binding, String(rows[input.limit - 1].id)) : null
      return { decks, nextCursor }
    } catch {
      return error(reply, 503, 'SERVICE_UNAVAILABLE', '暫時無法取得牌組列表。')
    }
  })
}
