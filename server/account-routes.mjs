import { createHash, createHmac } from 'node:crypto'
import { importJWK, SignJWT } from 'jose'
import { z } from 'zod'
import { hash, readCookie, secret, tokenPattern } from './security.mjs'
import { deckScope, oidcPaths, oidcScope } from '../shared/oidc.mjs'

const clientId = z.uuid()
const idToken = z.string().max(16_384).regex(/^[\w-]+\.[\w-]+\.[\w-]+$/)
const code = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
export const accountRedirect = z.string().trim().max(500).pipe(z.url()).refine((value) => {
  const url = new URL(value)
  return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
})
export const popupOrigin = accountRedirect.refine((value) => new URL(value).origin === value && !value.includes('*'))
const backendRequest = z.object({
  response_type: z.literal('code'), client_id: clientId, redirect_uri: accountRedirect,
  response_mode: z.literal('query').optional(),
  scope: z.literal(oidcScope), state: z.string().min(20).max(256).regex(/^[\w.~+-]+$/),
  nonce: z.string().min(16).max(256).regex(/^[\w.~+-]+$/),
  code_challenge: code, code_challenge_method: z.literal('S256'),
}).strict()
const popupRequest = backendRequest.extend({
  scope: z.literal(deckScope), response_mode: z.literal('web_message'), redirect_uri: popupOrigin,
})
const answer = z.discriminatedUnion('approve', [
  z.object({ approve: z.literal(true), idToken }).strict(),
  z.object({ approve: z.literal(false) }).strict(),
])
const tokenExchange = z.object({
  grant_type: z.literal('authorization_code'), client_id: clientId.optional(), redirect_uri: accountRedirect,
  code, code_verifier: z.string().min(43).max(128).regex(/^[A-Za-z0-9._~-]+$/),
}).strict()
const grantsRequest = z.object({ idToken, revokeClientId: clientId.optional() }).strict()
const algorithm = 'RS256'

function clientCredentials(header, mode) {
  const basic = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(header ?? '')?.[1]
  if (!basic) return null
  const decoded = Buffer.from(basic, 'base64').toString('utf8')
  const [id, appToken, extra] = decoded.split(':')
  if (extra !== undefined || !clientId.safeParse(id).success || !tokenPattern.test(appToken ?? '')
      || !appToken.startsWith('bn_' + mode + '_')) return null
  return { id, appToken }
}

export async function createOidcIssuer({ origin, signingJwk, subjectKey, clock }) {
  const { kty, n, e, kid } = signingJwk ?? {}
  if (kty !== 'RSA' || typeof n !== 'string' || Buffer.from(n, 'base64url').length < 256
      || typeof e !== 'string' || typeof kid !== 'string' || !kid || !signingJwk.d) {
    throw new Error('OIDC_SIGNING_JWK must be a private RSA signing key with at least 2048 bits and a kid')
  }
  const key = await importJWK(signingJwk, algorithm)
  return {
    origin,
    jwks: { keys: [{ kty, n, e, kid, alg: algorithm, use: 'sig' }] },
    discovery: {
      issuer: origin, authorization_endpoint: origin + oidcPaths.authorize,
      token_endpoint: origin + oidcPaths.token, jwks_uri: origin + oidcPaths.jwks,
      response_types_supported: ['code'], response_modes_supported: ['query', 'web_message'],
      grant_types_supported: ['authorization_code'], scopes_supported: [oidcScope, deckScope],
      subject_types_supported: ['pairwise'], id_token_signing_alg_values_supported: [algorithm],
      token_endpoint_auth_methods_supported: ['client_secret_basic', 'none'], code_challenge_methods_supported: ['S256'],
      claims_supported: ['iss', 'sub', 'aud', 'exp', 'iat', 'nonce'],
    },
    sign({ uid, nonce, clientId: audience, sector, expiresAt }) {
      const subject = createHmac('sha256', subjectKey).update(JSON.stringify(['bottleneko-oidc', sector, uid])).digest('base64url')
      return new SignJWT({ nonce }).setProtectedHeader({ alg: algorithm, kid })
        .setIssuer(origin).setAudience(audience).setSubject(subject)
        .setIssuedAt(Math.floor(clock() / 1000)).setExpirationTime(Math.floor(expiresAt / 1000)).sign(key)
    },
  }
}

export function registerAccountRoutes(app, { accounts, consentOrigin, issuer, verifyAccount, popupEnabled, mode, error, validate, limitPublic, localClient }) {
  // Only the isolated, in-memory SDK runner passes a loopback client.
  const loopback = mode === 'test' && [localClient, consentOrigin, issuer?.origin].every(value => /^http:\/\/localhost:\d+$/.test(value))
  const browserRequest = loopback ? popupRequest.extend({ redirect_uri: z.literal(localClient) }) : popupRequest
  const authRequest = z.discriminatedUnion('scope', [backendRequest, browserRequest])
  const popupExchange = loopback ? tokenExchange.extend({ redirect_uri: z.literal(localClient) }) : tokenExchange
  const enabled = Boolean(consentOrigin && issuer && verifyAccount)
  const issuerHost = enabled ? new URL(issuer.origin).host : null
  const secure = issuer?.origin.startsWith('https://')
  const cookieName = (id) => (secure ? '__Host-' : '') + 'bn_oauth_' + id
  const cookieAttributes = 'Path=/; HttpOnly; SameSite=Lax' + (secure ? '; Secure' : '')
  const unavailable = (reply) => error(reply, 503, 'ACCOUNT_API_UNAVAILABLE', '帳號授權服務暫時無法使用。')
  const missingRequest = (reply) => error(reply, 404, 'AUTHORIZATION_UNAVAILABLE', '授權請求已失效，請從應用重新開始。')
  async function issuerOnly(request, reply) {
    if (!enabled || request.headers.host?.toLowerCase() !== issuerHost) {
      return error(reply, 404, 'NOT_FOUND', '找不到對應的服務。')
    }
  }
  async function firstParty(request, reply) {
    if (request.headers.origin !== consentOrigin) return error(reply, 403, 'INVALID_ORIGIN', '請從 BottleNeko 主站操作。')
    reply.header('Access-Control-Allow-Origin', consentOrigin)
      .header('Access-Control-Allow-Credentials', 'true').header('Vary', 'Origin')
  }
  async function fromPopup(request, reply) {
    reply.header('Vary', 'Origin')
    if (!popupEnabled || !accounts.allowsOrigin(request.headers.origin)) {
      return reply.code(403).send({ error: 'invalid_client' })
    }
    reply.header('Access-Control-Allow-Origin', request.headers.origin)
  }
  const fromMainSite = [issuerOnly, firstParty]
  function browserProof(request) {
    const id = request.params.id
    if (!clientId.safeParse(id).success) return null
    const browserKey = readCookie(request.headers.cookie, cookieName(id))
    return code.safeParse(browserKey).success ? hash(browserKey) : null
  }
  async function identity(proof, reply, approving = false) {
    let result
    try { result = await verifyAccount(proof, { approving }) }
    catch { unavailable(reply); return null }
    if (result.status !== 'ok') {
      error(reply, 401, 'INVALID_ACCOUNT_SESSION', '請重新登入 BottleNeko。')
      return null
    }
    return { uid: result.uid, expiresAt: result.expiresAt }
  }

  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_request, body, done) => {
    const params = new URLSearchParams(body)
    const entries = [...params]
    done(null, new Set(params.keys()).size === entries.length ? Object.fromEntries(entries) : null)
  })
  app.get(oidcPaths.discovery, { preHandler: issuerOnly }, async () => popupEnabled ? issuer.discovery : {
    ...issuer.discovery, scopes_supported: [oidcScope], response_modes_supported: ['query'],
    token_endpoint_auth_methods_supported: ['client_secret_basic'],
  })
  app.get(oidcPaths.jwks, { preHandler: issuerOnly }, async () => issuer.jwks)
  app.get(oidcPaths.authorize, { exposeHeadRoute: false, preHandler: issuerOnly }, async (request, reply) => {
    if (limitPublic(request, reply, 'oauth-start', 40)) return
    const data = validate(authRequest, request.query, reply)
    if (!data) return
    if (data.scope === deckScope && !popupEnabled) return unavailable(reply)
    const browserKey = secret()
    const id = accounts.start(data, hash(browserKey))
    if (!id) return error(reply, 400, 'INVALID_CLIENT', '應用尚未開通貓罐子登入，或回呼網址與登記資料不符。')
    reply.header('Set-Cookie', cookieName(id) + '=' + browserKey + '; ' + cookieAttributes + '; Max-Age=900')
    return reply.redirect(new URL('/developer/authorize?request=' + id, consentOrigin).href)
  })
  for (const path of ['/oauth/requests/:id', '/oauth/account/grants']) {
    app.options(path, { preHandler: fromMainSite }, async (_request, reply) => reply
      .header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
      .header('Access-Control-Allow-Headers', 'Content-Type').code(204).send())
  }
  app.get('/oauth/requests/:id', { exposeHeadRoute: false, preHandler: fromMainSite }, async (request, reply) => {
    const proof = browserProof(request)
    return (proof && accounts.info(request.params.id, proof)) || missingRequest(reply)
  })
  app.post('/oauth/requests/:id', { preHandler: fromMainSite }, async (request, reply) => {
    if (limitPublic(request, reply, 'oauth-answer', 30)) return
    const data = validate(answer, request.body, reply)
    if (!data) return
    const proof = browserProof(request)
    if (!proof || !accounts.info(request.params.id, proof)) return missingRequest(reply)
    const account = data.approve ? await identity(data.idToken, reply, true) : null
    if (data.approve && !account) return
    const result = accounts.conclude(request.params.id, proof, account)
    if (!result) return missingRequest(reply)
    return reply.header('Set-Cookie', cookieName(request.params.id) + '=; ' + cookieAttributes + '; Max-Age=0').send(result)
  })
  app.post('/oauth/account/grants', { preHandler: fromMainSite }, async (request, reply) => {
    if (limitPublic(request, reply, 'oauth-grants', 30)) return
    const data = validate(grantsRequest, request.body, reply)
    if (!data) return
    const account = await identity(data.idToken, reply)
    if (!account) return
    if (data.revokeClientId) accounts.revoke(account.uid, data.revokeClientId)
    return { grants: accounts.list(account.uid) }
  })
  app.get('/oauth/popup/:id', { preHandler: [issuerOnly, fromPopup] }, async (request, reply) => {
    if (limitPublic(request, reply, 'popup-check', 60)) return
    if (!clientId.safeParse(request.params.id).success || !accounts.popup(request.params.id, request.headers.origin)) {
      return reply.code(403).send({ error: 'invalid_client' })
    }
    return reply.code(204).send()
  })
  app.options(oidcPaths.token, { preHandler: [issuerOnly, fromPopup] }, async (_request, reply) => reply
    .header('Access-Control-Allow-Methods', 'POST').header('Access-Control-Allow-Headers', 'Content-Type').code(204).send())
  app.post(oidcPaths.token, { preHandler: issuerOnly }, async (request, reply) => {
    const popup = request.headers.authorization === undefined && request.headers.origin !== undefined
    if (popup) {
      await fromPopup(request, reply)
      if (reply.sent) return
    }
    if (limitPublic(request, reply, 'oauth-token', 60)) return
    const client = clientCredentials(request.headers.authorization, mode)
    if (!popup && (!client || !accounts.authenticate(client.id, hash(client.appToken)))) {
      return reply.header('WWW-Authenticate', 'Basic realm="BottleNeko"').code(401).send({ error: 'invalid_client' })
    }
    if (request.headers['content-type']?.split(';')[0].toLowerCase() !== 'application/x-www-form-urlencoded') {
      return reply.code(400).send({ error: 'invalid_request' })
    }
    const exchange = (popup ? popupExchange : tokenExchange).safeParse(request.body)
    if (!exchange.success) return reply.code(400).send({ error: 'invalid_request' })
    const data = exchange.data
    if (popup) {
      if (!data.client_id || data.redirect_uri !== request.headers.origin || !accounts.popup(data.client_id, data.redirect_uri)) {
        return reply.code(401).send({ error: 'invalid_client' })
      }
    } else {
      if (data.client_id && data.client_id !== client.id) return reply.code(400).send({ error: 'invalid_request' })
      data.client_id = client.id
    }
    const challenge = createHash('sha256').update(data.code_verifier).digest('base64url')
    const result = accounts.redeem(popup ? null : hash(client.appToken), data, challenge)
    if (!result) return reply.code(400).send({ error: 'invalid_grant' })
    return reply.header('Pragma', 'no-cache').send({
      access_token: result.accountToken, ...(popup ? {} : { id_token: await issuer.sign(result) }),
      token_type: 'Bearer', expires_in: result.expiresIn, scope: result.scope,
    })
  })
}
