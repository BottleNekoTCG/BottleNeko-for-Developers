import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import Fastify from 'fastify'
import { createFirebaseOwner } from '../../server/firebase-owner.mjs'
import { createOidcIssuer, registerAccountRoutes } from '../../server/account-routes.mjs'
import { registerAccountDecks } from '../../server/account-decks.mjs'
import { openStore } from '../../server/store.mjs'
import { secret } from '../../server/security.mjs'
import { sdkPage } from '../../src/sdk-example.js'
import { client, firebaseConfig, issuer, mainSite, prepareSite, publicDir } from './site.mjs'

function server(origin) {
  const app = Fastify({ bodyLimit: 24576, genReqId: () => randomUUID() })
  const host = new URL(origin).host
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff')
      .header('X-Frame-Options', 'DENY').header('Referrer-Policy', 'no-referrer')
    if (request.headers.host !== host || !['127.0.0.1', '::1'].includes(request.ip)) {
      return reply.code(403).send()
    }
  })
  return app
}

const error = (reply, status, code, message) => reply.code(status).send({ error: { code, message } })
function validate(schema, data, reply) {
  const parsed = schema.safeParse(data)
  if (parsed.success) return parsed.data
  error(reply, 400, 'INVALID_INPUT', '請重新登入。')
  return null
}

async function ws(path, authorization) {
  return fetch('https://api.bottleneko.app' + path, {
    headers: { authorization, accept: 'application/json' }, redirect: 'error',
    cache: 'no-store', signal: AbortSignal.timeout(10000),
  })
}

export function summaries(decks) {
  if (!Array.isArray(decks)) throw new Error('WS did not return a deck list')
  const visible = decks.filter(deck => deck?.isOnline === true)
  return visible.map((deck, i) => {
    if (!Number.isFinite(Date.parse(deck.updatedAt))) throw new Error('Invalid WS timestamp')
    return {
      id: visible.length - i, code: typeof deck.code === 'string' ? deck.code : null,
      title: typeof deck.title === 'string' ? deck.title : null,
      visibility: deck.isPublic === true ? 'public' : 'private', updatedAt: deck.updatedAt,
    }
  })
}

function serveLogin(site, html, authDomain) {
  site.get('/auth/me', async (request, reply) => {
    const authorization = request.headers.authorization
    if (!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(authorization ?? '')) return reply.code(401).send()
    try {
      const response = await ws('/auth/me', authorization)
      if (!response.ok) return reply.code(response.status).send()
      return await response.json()
    } catch { return reply.code(503).send() }
  })
  const types = {
    '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2',
    '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon',
    '.webmanifest': 'application/manifest+json', '.jpg': 'image/jpeg',
  }
  site.get('/*', async (request, reply) => {
    const file = request.params['*']
    if (['login', 'developer/authorize'].includes(file)) {
      return reply.header('Content-Security-Policy', [
        "default-src 'self'", "base-uri 'none'", "frame-ancestors 'none'",
        "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https:", "font-src 'self' data:",
        "script-src 'self' 'unsafe-inline' https://apis.google.com https://www.google.com https://www.gstatic.com",
        "connect-src 'self' " + issuer + " https://*.googleapis.com https://apis.google.com https://www.google.com",
        'frame-src https://' + authDomain + ' https://www.google.com https://recaptcha.google.com',
      ].join('; ')).type('text/html; charset=utf-8').send(html)
    }
    const type = types[extname(file)]
    if (!type || !/^[\w./-]+$/.test(file) || file.includes('..') || file === 'sw.js') return reply.code(404).send()
    try { return reply.type(type).send(await readFile(join(publicDir, file))) }
    catch { return reply.code(404).send() }
  })
}

async function start() {
  const cfg = await firebaseConfig()
  const authDomain = cfg.NUXT_PUBLIC_FIREBASE_CONFIG_AUTH_DOMAIN
  const firebase = createFirebaseOwner({
    apiKey: cfg.NUXT_PUBLIC_FIREBASE_CONFIG_API_KEY, appId: cfg.NUXT_PUBLIC_FIREBASE_CONFIG_APP_ID, authDomain,
    projectId: cfg.NUXT_PUBLIC_FIREBASE_CONFIG_PROJECT_ID, origin: mainSite, ownerUid: secret(),
  })
  const htmlPath = join(publicDir, '200.html')
  let html = await readFile(htmlPath, 'utf8').catch(() => '')
  if (!html.includes(cfg.NUXT_PUBLIC_FIREBASE_CONFIG_API_KEY) || !html.includes(mainSite)) {
    await prepareSite()
    html = await readFile(htmlPath, 'utf8')
  }

  const mode = 'test'
  const tokenEncryptionKey = secret()
  const store = openStore(':memory:', { mode, retentionDays: 1, tokenEncryptionKey })
  const { token } = store.create({
    label: 'BottleNeko SDK 本機測試', partner: '貓罐子', contact: '', purpose: '本人牌組列表驗收',
    minute_limit: 60, day_limit: 500, expires_at: null, oauth_popup_origin: client,
  })
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const provider = await createOidcIssuer({
    origin: issuer, subjectKey: tokenEncryptionKey, clock: Date.now,
    signingJwk: { ...privateKey.export({ format: 'jwk' }), kid: randomUUID() },
  })
  const snapshots = new Map()
  // Only a confirmed consent POST can load WS. No Firebase proof is retained.
  async function verifyAccount(proof, { approving }) {
    const identity = await firebase.verifyAccount(proof, Date.now())
    if (identity.status !== 'ok' || !approving) return identity
    const response = await ws('/decks/mine?isOnline=true&sort=updatedAt&order=desc', 'Bearer ' + proof)
    if (!response.ok) throw new Error('WS unavailable')
    const rows = summaries(await response.json())
    const expiresAt = Math.min(identity.expiresAt, Date.now() + 900000)
    snapshots.set(identity.uid, { rows, expiresAt })
    return { ...identity, expiresAt }
  }
  const reader = {
    async list(uid, before, limit) {
      const snapshot = snapshots.get(uid)
      if (!snapshot || snapshot.expiresAt <= Date.now()) throw new Error('Snapshot expired')
      const offset = before === null ? 0 : snapshot.rows.length - before + 1
      return snapshot.rows.slice(offset, offset + limit)
    },
  }
  const site = server(mainSite)
  serveLogin(site, html, authDomain)
  const auth = server(issuer)
  const common = { issuer: provider, consentOrigin: mainSite, localClient: client, mode, error, validate }
  registerAccountRoutes(auth, {
    ...common, accounts: store.accounts, verifyAccount, popupEnabled: true,
    limitPublic(_request, reply, action, max) {
      const wait = store.reserveLogin(action, max)
      if (!wait) return false
      reply.header('Retry-After', wait).code(429).send({ error: 'rate_limited' })
      return true
    },
  })
  const demo = server(client)
  demo.decorateRequest('access', null)
  demo.addHook('onRequest', async (_request, reply) => {
    reply.header('Content-Security-Policy', "default-src 'self'; connect-src 'self' " + issuer + "; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  })
  demo.addHook('onSend', async (request, reply, payload) => {
    if (request.access?.tracked) store.finish(request.id, reply.statusCode, Math.round(reply.elapsedTime))
    return payload
  })
  registerAccountDecks(demo, { ...common, store, origin: client, reader, tokenEncryptionKey })
  for (const [path, filename, type] of [
    ['/', 'index.html', 'text/html'], ['/client.js', 'client.js', 'text/javascript'],
    ['/style.css', 'style.css', 'text/css'], ['/icon.png', '../../public/pwa/icon-192.png', 'image/png'],
  ]) {
    const body = await readFile(new URL(filename, import.meta.url))
    demo.get(path, async (_request, reply) => reply.type(type).send(body))
  }
  demo.get('/config.js', async (_request, reply) => reply.type('text/javascript')
    .send('window.sdkClientId = ' + JSON.stringify(token.oauth_popup_client_id) + ';'))
  // Run the documentation sample unmodified, allowing only its own inline blocks.
  const example = sdkPage(client, token.oauth_popup_client_id)
  const cspHash = block => "'sha256-" + createHash('sha256').update(block).digest('base64') + "'"
  const script = cspHash(example.match(/<script type="module">([\s\S]*?)<\/script>/)[1])
  const style = cspHash(example.match(/<style>([\s\S]*?)<\/style>/)[1])
  demo.get('/example', async (_request, reply) => reply
    .header('Content-Security-Policy', [
      "default-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'",
      "script-src 'self' " + script, 'style-src ' + style, "connect-src 'self' " + issuer,
    ].join('; '))
    .type('text/html; charset=utf-8').send(example))
  const prune = setInterval(() => {
    const now = Date.now()
    store.prune()
    for (const [uid, item] of snapshots) if (item.expiresAt <= now) snapshots.delete(uid)
  }, 30000).unref()
  const services = [[site, mainSite], [auth, issuer], [demo, client]]
  async function stop() {
    clearInterval(prune)
    await Promise.all(services.map(([app]) => app.close()))
    snapshots.clear()
    store.close()
  }
  try {
    for (const [app, url] of services) await app.listen({ host: 'localhost', port: Number(new URL(url).port) })
  } catch (cause) {
    await stop()
    throw cause
  }
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop)
  console.log('BottleNeko SDK 本機測試 ' + client + '/')
}

if (import.meta.main) await start()
