import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { createLocalJWKSet, exportJWK, generateKeyPair, jwtVerify, SignJWT } from 'jose'
import { solveChallenge } from 'altcha-lib'
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2'
import { tmpdir } from 'node:os'
import { setTimeout } from 'node:timers/promises'
import { buildApp } from '../server/app.mjs'
import { createFixtureReader } from '../server/decks.mjs'
import { createFirebaseOwner } from '../server/firebase-owner.mjs'
import { hashPassword, secret } from '../server/security.mjs'
import { legalVersion } from '../shared/legal.mjs'
import { apiReleases } from '../shared/api-changelog.mjs'
import { openStore } from '../server/store.mjs'
import { applicationSender, createApplicationMail } from '../server/application-mail.mjs'
import { createGithubFeedbackPublisher } from '../server/github-feedback.mjs'

const origin = 'https://developers.example.test'
const password = 'test-owner-password-platform-only'
const passwordHash = hashPassword(password)
const tokenEncryptionKey = secret()
const firebaseConfig = {
  origin, projectId: 'bottleneko-test', authDomain: 'bottleneko-test.firebaseapp.com',
  apiKey: 'fixture-key', appId: 'fixture-app', ownerUid: 'owner-fixture',
}
const currentPaths = ['/api/ws/decks/{code}', '/api/ws/decks/batch', '/api/token/usage']
const specPaths = [...currentPaths, '/.well-known/openid-configuration', '/oauth/jwks', '/oauth/authorize', '/oauth/token', '/oauth/popup/{id}', '/sdk.js', '/api/ws/me/decks', '/api/developer', '/api/developer/sdk']
const currentScopes = ['ws.decks.query', 'ws.decks.batch']
const defaultToken = {
  label: 'Deck import', partner: 'Partner fixture', contact: '', purpose: 'Fixture',
  minute_limit: 60, day_limit: 500, expires_at: null,
}

test('third-party sign-in issues verifiable tokens only through the registered OpenID issuer', async (t) => {
  const issuer = 'https://auth.example.test'
  const mainSite = 'https://bottleneko.example.test'
  const callback = 'https://partner.example.test/connected'
  const secondCallback = 'https://other-partner.example.test/connected'
  const { privateKey } = await generateKeyPair('RS256', { extractable: true })
  const signingJwk = { ...await exportJWK(privateKey), kid: 'test-oidc-key' }
  const users = { 'signed.in.alpha': 'alpha', 'signed.in.beta': 'beta' }
  let now = Date.UTC(2026, 11, 15, 2)
  const app = await setup(t, {
    clock: () => now, oidc: { origin: issuer, signingJwk }, accountConsentOrigin: mainSite,
    verifyAccount: async (token) => users[token]
      ? { status: 'ok', uid: users[token], expiresAt: now + 30 * 60_000 }
      : { status: 'invalid' },
  })
  const owner = await admin(app)
  const host = new URL(issuer).host
  const request = (method, url, payload, headers = {}) => app.inject({ method, url, payload, headers: { host, ...headers } })
  const discovery = (await request('GET', '/.well-known/openid-configuration')).json()
  assert.equal(discovery.issuer, issuer)
  assert.equal(discovery.token_endpoint, issuer + '/oauth/token')
  assert.deepEqual(discovery.scopes_supported, ['openid'])
  for (const url of ['/sdk.js', '/api/ws/me/decks']) {
    assert.equal((await app.inject({ url, headers: { host: new URL(origin).host } })).statusCode, 404)
  }
  assert.equal((await app.inject({ url: '/.well-known/openid-configuration' })).statusCode, 404)
  assert.equal((await request('GET', '/admin')).statusCode, 404)
  assert.equal((await request('GET', '/api/ws/me/decks')).statusCode, 404)
  const jwks = (await request('GET', '/oauth/jwks')).json()
  assert.deepEqual(Object.keys(jwks.keys[0]).sort(), ['alg', 'e', 'kid', 'kty', 'n', 'use'])
  const keys = createLocalJWKSet(jwks)

  async function makeApp(label, oauth_redirect_uri) {
    const response = await owner('POST', '/manage/tokens', { ...defaultToken, label, oauth_redirect_uri })
    assert.equal(response.statusCode, 201, response.body)
    return response.json()
  }

  const approved = await makeApp('Approved', callback)
  const second = await makeApp('Second approved', secondCallback)
  const standard = await makeApp('Public only', null)
  const proof = 'p'.repeat(64)
  const state = 's'.repeat(42)
  const nonce = 'n'.repeat(43)
  const consent = (method, url, payload, cookie, site = mainSite) => request(method, url, payload, {
    origin: site, ...(cookie ? { cookie } : {}),
  })
  async function start(client, redirect_uri = client.token.oauth_redirect_uri ?? callback) {
    const query = new URLSearchParams({
      client_id: String(client.token.oauth_client_id), redirect_uri, response_type: 'code', state, nonce, scope: 'openid',
      code_challenge_method: 'S256', code_challenge: createHash('sha256').update(proof).digest('base64url'),
    })
    return request('GET', '/oauth/authorize?' + query)
  }
  function exchange(client, code, verifier = proof) {
    const payload = new URLSearchParams({
      grant_type: 'authorization_code', redirect_uri: client.token.oauth_redirect_uri, code, code_verifier: verifier,
    }).toString()
    const credential = client.token.oauth_client_id + ':' + client.plaintext
    return request('POST', '/oauth/token', payload, {
      authorization: 'Basic ' + Buffer.from(credential).toString('base64'), 'content-type': 'application/x-www-form-urlencoded',
    })
  }
  async function approve(client, user) {
    const begin = await start(client)
    assert.equal(begin.statusCode, 302, begin.body)
    const firstParty = new URL(begin.headers.location)
    assert.equal(firstParty.origin, mainSite)
    assert.match(begin.headers['set-cookie'], /^__Host-bn_oauth_.+HttpOnly; SameSite=Lax; Secure/)
    const cookie = begin.headers['set-cookie'].split(';')[0]
    const requestPath = '/oauth/requests/' + firstParty.searchParams.get('request')
    const preflight = await consent('OPTIONS', requestPath)
    assert.equal(preflight.statusCode, 204)
    assert.equal(preflight.headers['access-control-allow-origin'], mainSite)
    assert.equal(preflight.headers['access-control-allow-credentials'], 'true')
    assert.equal((await consent('GET', requestPath)).statusCode, 404)
    assert.equal((await consent('POST', requestPath, { approve: true, idToken: user }, cookie, 'https://other.example.test')).statusCode, 403)
    assert.equal((await consent('GET', requestPath, undefined, cookie)).json().appName, client.token.label)
    assert.equal((await consent('POST', requestPath, { approve: true, idToken: 'not.a.user' }, cookie)).statusCode, 401)
    const result = await consent('POST', requestPath, { approve: true, idToken: user }, cookie)
    assert.equal(result.statusCode, 200, result.body)
    const redirect = new URL(result.json().redirect)
    assert.equal(redirect.origin + redirect.pathname, client.token.oauth_redirect_uri)
    assert.equal(redirect.searchParams.get('state'), state)
    assert.deepEqual([...redirect.searchParams.keys()].sort(), ['code', 'state'])
    assert.equal((await consent('POST', requestPath, { approve: true, idToken: user }, cookie)).statusCode, 404)
    return redirect.searchParams.get('code')
  }
  async function verifiedIdentity(client, token) {
    assert.equal(token.token_type, 'Bearer')
    assert.equal(token.scope, 'openid')
    assert.equal(token.expires_in, 900)
    assert.match(token.access_token, /^bn_user_test_/)
    const { payload } = await jwtVerify(token.id_token, keys, {
      issuer, audience: client.token.oauth_client_id, algorithms: ['RS256'], currentDate: new Date(now),
    })
    assert.equal(payload.nonce, nonce)
    assert.deepEqual(Object.keys(payload).sort(), ['aud', 'exp', 'iat', 'iss', 'nonce', 'sub'])
    return payload.sub
  }

  assert.equal((await start(standard)).statusCode, 400)
  assert.equal((await start(approved, 'https://partner.example.test/elsewhere')).statusCode, 400)
  const rejectedCredential = await exchange({ token: approved.token, plaintext: second.plaintext }, 'x'.repeat(43))
  assert.equal(rejectedCredential.statusCode, 401)
  assert.equal(rejectedCredential.json().error, 'invalid_client')
  const deniedStart = await start(approved)
  const deniedPath = '/oauth/requests/' + new URL(deniedStart.headers.location).searchParams.get('request')
  const denied = await consent('POST', deniedPath, { approve: false }, deniedStart.headers['set-cookie'].split(';')[0])
  assert.equal(new URL(denied.json().redirect).searchParams.get('error'), 'access_denied')
  const alphaCode = await approve(approved, 'signed.in.alpha')
  assert.equal((await exchange(second, alphaCode)).json().error, 'invalid_grant')
  assert.equal((await exchange(approved, alphaCode, 'z'.repeat(64))).json().error, 'invalid_grant')
  const outcomes = await Promise.all([exchange(approved, alphaCode), exchange(approved, alphaCode)])
  assert.deepEqual(outcomes.map(({ statusCode }) => statusCode).sort(), [200, 400])
  const exchanged = outcomes.find(({ statusCode }) => statusCode === 200)
  assert.equal(exchanged.headers['cache-control'], 'no-store')
  const alpha = await verifiedIdentity(approved, exchanged.json())
  const beta = await verifiedIdentity(approved, (await exchange(approved, await approve(approved, 'signed.in.beta'))).json())
  const otherSiteAlpha = await verifiedIdentity(second, (await exchange(second, await approve(second, 'signed.in.alpha'))).json())
  assert.notEqual(alpha, beta)
  assert.notEqual(alpha, otherSiteAlpha)
  assert.notEqual(alpha, 'alpha')

  const unclaimed = await approve(approved, 'signed.in.alpha')
  const grants = '/oauth/account/grants'
  assert.deepEqual((await consent('POST', grants, { idToken: 'signed.in.beta' })).json().grants.map(({ clientId }) => clientId), [approved.token.oauth_client_id])
  const revocation = await consent('POST', grants, { idToken: 'signed.in.alpha', revokeClientId: approved.token.oauth_client_id })
  assert.deepEqual(revocation.json().grants.map(({ clientId }) => clientId), [second.token.oauth_client_id])
  assert.equal((await exchange(approved, unclaimed)).json().error, 'invalid_grant')

  const expiredCode = await approve(approved, 'signed.in.alpha')
  now += 3 * 60_000
  assert.equal((await exchange(approved, expiredCode)).json().error, 'invalid_grant')

  const rotated = (await owner('POST', '/manage/tokens/' + approved.token.id + '/rotate')).json()
  assert.equal(rotated.token.oauth_client_id, approved.token.oauth_client_id)
  const stable = await verifiedIdentity(rotated, (await exchange(rotated, await approve(rotated, 'signed.in.alpha'))).json())
  assert.equal(stable, alpha)
})

async function admin(app) {
  const session = await app.inject({ method: 'POST', url: '/manage/session', headers: { origin }, payload: { password } })
  assert.equal(session.statusCode, 200)
  assert.match(session.headers['set-cookie'], /__Host-bn_admin=.*HttpOnly; SameSite=Strict; Secure/)
  return (method, url, payload) => app.inject({
    method, url, payload, headers: { origin, cookie: session.headers['set-cookie'].split(';')[0] },
  })
}

async function create(app, overrides = {}) {
  const owner = await admin(app)
  const result = await owner('POST', '/manage/tokens', { ...defaultToken, ...overrides })
  assert.equal(result.statusCode, 201, result.body)
  return { owner, ...result.json() }
}

function fetchWith(app, token, url) {
  return app.inject({ url, headers: { authorization: 'Bearer ' + token } })
}

async function setup(t, overrides = {}) {
  const app = await buildApp({ origin, passwordHash, tokenEncryptionKey, mode: 'test', filename: ':memory:', ...overrides })
  t.after(() => app.close())
  return app
}

test('owner-only login and mutations, with cookie and origin enforcement', async (t) => {
  const app = await setup(t)
  assert.equal((await app.inject({ url: '/manage/dashboard' })).statusCode, 401)
  assert.equal((await app.inject({ method: 'POST', url: '/register' })).statusCode, 404)
  const wrongOrigin = await app.inject({ method: 'POST', url: '/manage/session', headers: { origin: 'https://other.test' }, payload: { password } })
  assert.equal(wrongOrigin.statusCode, 403)
  const wrongPassword = await app.inject({ method: 'POST', url: '/manage/session', headers: { origin }, payload: { password: 'bad-password' } })
  assert.equal(wrongPassword.statusCode, 401)
  const owner = await admin(app)
  assert.equal((await owner('GET', '/manage/dashboard')).statusCode, 200)
  assert.equal((await owner('DELETE', '/manage/session')).statusCode, 200)
  assert.equal((await owner('GET', '/manage/dashboard')).statusCode, 401)
})

test('live Firebase login pins the owner and keeps the management session active without Firebase renewal', async (t) => {
  const startedAt = Date.UTC(2026, 11, 12, 4)
  const day = 86_400_000
  let now = startedAt
  let revoked = false
  let accountLookups = 0
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const keys = createLocalJWKSet({ keys: [{ ...await exportJWK(publicKey), kid: 'firebase-test-key' }] })
  const owner = createFirebaseOwner(firebaseConfig, {
    keys,
    async fetch(url, options) {
      accountLookups += 1
      assert.equal(url.origin, 'https://identitytoolkit.googleapis.com')
      assert.equal(options.headers.Referer, origin + '/')
      assert.match(JSON.parse(options.body).idToken, /^[\w-]+\.[\w-]+\.[\w-]+$/)
      const token = JSON.parse(options.body).idToken
      const { sub } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))
      return Response.json({ users: [{ localId: sub, validSince: revoked ? String(now / 1000 + 1) : '0' }] })
    },
  })
  const sign = ({ uid = firebaseConfig.ownerUid, audience = firebaseConfig.projectId, age = 0 } = {}) =>
    new SignJWT({ auth_time: now / 1000 - age, firebase: { sign_in_provider: 'google.com' } })
      .setProtectedHeader({ alg: 'RS256', kid: 'firebase-test-key' })
      .setSubject(uid)
      .setAudience(audience)
      .setIssuer('https://securetoken.google.com/' + firebaseConfig.projectId)
      .setIssuedAt(now / 1000)
      .setExpirationTime(now / 1000 + 3600)
      .sign(privateKey)
  await assert.rejects(buildApp({ mode: 'live', passwordHash }), /Firebase/)
  const app = await setup(t, {
    mode: 'live', firebaseOwner: owner, reader: createFixtureReader(), clock: () => now,
    applicationMail: { async verify(value) { assert.equal(value, 'abcdefghijklmnop') } },
  })
  const signIn = (payload) => app.inject({ method: 'POST', url: '/manage/session', headers: { origin }, payload })
  assert.equal((await signIn({ password })).statusCode, 400)
  assert.deepEqual((await app.inject({ url: '/manage/auth-config' })).json(), { kind: 'firebase', firebase: owner.publicConfig })
  assert.equal((await signIn({ idToken: await sign({ uid: 'other-user' }) })).statusCode, 403)
  assert.equal((await signIn({ idToken: await sign({ audience: 'other-project' }) })).statusCode, 401)
  assert.equal((await signIn({ idToken: await sign({ age: 301 }) })).statusCode, 401)
  const firstIdToken = await sign()
  revoked = true
  assert.equal((await signIn({ idToken: firstIdToken })).statusCode, 401)
  revoked = false
  const login = await signIn({ idToken: firstIdToken })
  assert.equal(login.statusCode, 200)
  assert.match(login.headers['set-cookie'], /HttpOnly; SameSite=Strict; Secure; Max-Age=34560000$/)
  const cookie = login.headers['set-cookie'].split(';')[0]
  const lookupsAfterLogin = accountLookups
  assert.equal(lookupsAfterLogin, 2)
  const send = (method, url, payload) => app.inject({ method, url, payload, headers: { origin, cookie } })
  const created = await send('POST', '/manage/tokens', defaultToken)
  assert.equal(created.statusCode, 201)
  const revealPath = '/manage/tokens/' + created.json().token.id + '/reveal'
  now += 2 * 60 * 60 * 1000
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const revealed = await send('POST', revealPath)
    assert.equal(revealed.statusCode, 200)
    assert.equal(revealed.json().plaintext, created.json().plaintext)
    assert.equal(revealed.headers['set-cookie'], undefined)
  }
  const mailPath = '/manage/applications/mail'
  const mailSetup = { appPassword: 'abcd efgh ijkl mnop' }
  assert.equal((await app.inject({ method: 'PUT', url: mailPath, headers: { origin }, payload: mailSetup })).statusCode, 401)
  assert.equal((await app.inject({
    method: 'PUT', url: mailPath, headers: { cookie, origin: 'https://other.test' }, payload: mailSetup,
  })).statusCode, 403)
  assert.equal((await send('PUT', mailPath, mailSetup)).json().configured, true)
  const renewedAt = startedAt + 399.5 * day
  now = renewedAt
  const renewed = await send('GET', '/manage/dashboard')
  assert.equal(renewed.statusCode, 200)
  assert.equal(renewed.headers['set-cookie'], login.headers['set-cookie'])
  assert.equal((await send('GET', '/manage/dashboard')).headers['set-cookie'], undefined)
  now = startedAt + 400 * day
  assert.equal((await send('POST', revealPath)).statusCode, 200)
  now = renewedAt + 400 * day
  assert.equal((await send('GET', '/manage/dashboard')).statusCode, 401)
  assert.equal((await send('POST', revealPath)).statusCode, 401)
  assert.equal((await send('PUT', mailPath, mailSetup)).statusCode, 401)
  assert.equal(accountLookups, lookupsAfterLogin)

  const secondLogin = await signIn({ idToken: await sign() })
  assert.equal(secondLogin.statusCode, 200)
  const secondCookie = secondLogin.headers['set-cookie'].split(';')[0]
  const secondSession = (method, url) => app.inject({ method, url, headers: { origin, cookie: secondCookie } })
  now += 2 * day
  const logout = await secondSession('DELETE', '/manage/session')
  assert.equal(logout.headers['set-cookie'], '__Host-bn_admin=; Path=/; HttpOnly; SameSite=Strict; Secure; Max-Age=0')
  assert.equal((await secondSession('POST', revealPath)).statusCode, 401)
  const accountProof = await sign({ uid: 'other-user', age: 301 })
  assert.deepEqual(await owner.verifyAccount(accountProof, now), { status: 'ok', uid: 'other-user', expiresAt: now + 3_600_000 })
  assert.equal((await owner.verifyAccount(await sign({ audience: 'other-project' }), now)).status, 'invalid')
  revoked = true
  assert.equal((await owner.verifyAccount(accountProof, now)).status, 'invalid')
})

test('guarded docs and API preserve card counts and uniform missing responses', async (t) => {
  const app = await setup(t)
  const noToken = await app.inject({ url: '/api/docs/openapi.json' })
  assert.equal(noToken.statusCode, 401)
  assert.equal(noToken.headers['cache-control'], 'no-store')
  const { owner, plaintext } = await create(app)
  assert.match(plaintext, /^bn_test_/)
  const dashboard = await owner('GET', '/manage/dashboard')
  assert.doesNotMatch(dashboard.body, /plaintext|token_hash/)
  assert.ok(!dashboard.body.includes(plaintext))
  const docs = await fetchWith(app, plaintext, '/api/docs')
  assert.equal(docs.statusCode, 200)
  assert.deepEqual(docs.json().operations.map(({ path }) => path), currentPaths)
  const spec = await fetchWith(app, plaintext, '/api/docs/openapi.json')
  assert.deepEqual(Object.keys(spec.json().paths), specPaths)
  assert.equal(spec.headers['cache-control'], 'no-store')
  assert.match(spec.headers['content-disposition'], /attachment/)
  const demo = await fetchWith(app, plaintext, '/api/ws/decks/DEMO2026?format=card')
  assert.deepEqual(demo.json().cards, [
    { cardId: 'DAL/W79-001', quantity: 2 },
    { cardId: 'DAL/W79-002', quantity: 1 },
    { cardId: 'DAL/W79-003', quantity: 1 },
  ])
  const legacy = await fetchWith(app, plaintext, '/api/ws/decks/LEGACY2026?format=card')
  assert.deepEqual(legacy.json().cards, demo.json().cards.slice(0, 2))
  const missing = await Promise.all(['PRIVATE2026', 'HIDDEN2026', 'UNLISTED2026', 'MISSING2026'].map((code) => fetchWith(app, plaintext, '/api/ws/decks/' + code)))
  assert.ok(missing.every(({ statusCode, body }) => statusCode === 404 && body === missing[0].body))
  const logs = await owner('GET', '/manage/usage')
  assert.equal(logs.json().logs.length, 8)
  assert.ok(!logs.body.includes('PRIVATE2026') && !logs.body.includes(plaintext))
  assert.equal(logs.json().logs[0].route, '/api/ws/decks/{code}')
  assert.equal(logs.json().logs.filter(({ charged }) => charged).length, 6)
})

test('published URLs and /api share authorization, payloads, quota and one usage event per call', async t => {
  const app = await setup(t, { clock: () => Date.UTC(2026, 11, 18) })
  const { owner, token, plaintext } = await create(app, { minute_limit: 20 })
  const headers = { authorization: 'Bearer ' + plaintext, origin }
  async function pair(previous, current, status, payload) {
    const method = payload ? 'POST' : 'GET'
    const responses = []
    for (const url of [previous, current]) {
      const anonymous = await app.inject({ method, url, payload, headers: { origin } })
      assert.equal(anonymous.statusCode, 401, url)
      const response = await app.inject({ method, url, payload, headers })
      assert.equal(response.statusCode, status, url)
      assert.equal(response.headers.location, undefined)
      responses.push([response.headers['content-type'], response.body])
    }
    assert.deepEqual(responses[0], responses[1])
    return responses[1][1]
  }
  for (const path of ['docs', 'docs/guide.md', 'docs/openapi.json', 'developer', 'token/usage']) {
    const body = await pair('/v1/' + path, '/api/' + path, 200)
    assert.doesNotMatch(body, /\/v\d+\//)
  }
  for (const format of ['json', 'txt&group=true&en=true&rare=true', 'card']) {
    const suffix = 'DEMO2026?format=' + format
    await pair('/v2/ws/decks/' + suffix, '/api/ws/decks/' + suffix, 200)
    await pair('/v2/ws/decks/batch?format=' + format, '/api/ws/decks/batch?format=' + format,
      200, { codes: ['DEMO2026', 'PRIVATE2026'] })
  }
  await pair('/v2/ws/decks/PRIVATE2026', '/api/ws/decks/PRIVATE2026', 404)
  await pair('/v2/ws/decks/DEMO2026?format=pdf', '/api/ws/decks/DEMO2026?format=pdf', 400)
  await pair('/v2/ws/decks/DEMO2026', '/api/ws/decks/DEMO2026', 429)
  const usage = JSON.parse(await pair('/v1/token/usage', '/api/token/usage', 200))
  assert.equal(usage.limits.perMinute.used, 20)
  const logs = (await owner('GET', '/manage/usage')).json().logs
  assert.equal(logs.filter(row => row.charged).length, 14)
  assert.equal(logs.reduce((total, row) => total + row.charged, 0), 20)
  assert.ok(logs.every(row => row.route.startsWith('/api/')))
  await owner('POST', '/manage/tokens/' + token.id + '/pause')
  await pair('/v2/ws/decks/DEMO2026', '/api/ws/decks/DEMO2026', 401)
})

test('deck API offers limited JSON, main-site TXT and ordered batch results', async (t) => {
  const app = await setup(t)
  const { owner, plaintext } = await create(app, { minute_limit: 16 })
  const get = (path) => fetchWith(app, plaintext, path)
  const batch = (codes, query = '') => app.inject({
    method: 'POST', url: '/api/ws/decks/batch' + query, headers: { authorization: 'Bearer ' + plaintext }, payload: { codes },
  })
  assert.equal((await app.inject({ method: 'POST', url: '/api/ws/decks/batch', payload: { codes: ['DEMO2026'] } })).statusCode, 401)
  const detail = await get('/api/ws/decks/DEMO2026')
  assert.equal(detail.statusCode, 200)
  const fixtureCards = ['DAL/W79-001', 'DAL/W79-001', 'DAL/W79-002', 'DAL/W79-003'].map((id) => ({
    id, title: '示範卡 ' + id, type: 'キャラ', color: 'Y', level: 0, cost: 0, attack: 1500, soul: 1,
    rare: 'C', trigger: ['soul', 'soul'], feature: ['示範特徵'], effect: '示範效果',
  }))
  assert.deepEqual(detail.json(), {
    name: '示範牌組', code: 'DEMO2026', cards: fixtureCards,
    author: { name: '示範作者', head: 'https://example.test/avatar.png' },
    title: '示範牌組', description: 'BottleNeko 開發者測試牌組。',
  })
  const withMissingCardDetail = await get('/api/ws/decks/TEXT2026')
  assert.deepEqual(withMissingCardDetail.json().cards.at(-1), {
    id: 'DAL/W79-999', title: null, type: null, color: null, level: null, cost: null, attack: null, soul: null,
    rare: null, trigger: [], feature: [], effect: null,
  })
  const txt = await get('/api/ws/decks/TEXT2026?format=txt')
  assert.equal(txt.body, 'DAL/W79-001SP\nDAL/W79-001SP\nDAL/W79-002\nDAL/W79-001')
  const grouped = await get('/api/ws/decks/TEXT2026?format=txt&group=true&rare=true&en=true')
  assert.equal(grouped.body, 'DAL/W79-E001 3\nDAL/W79-E002 1')
  assert.match(grouped.headers['content-type'], /^text\/plain/)
  assert.equal((await get('/api/ws/decks/TEXT2026?format=pdf')).statusCode, 400)
  const codes = ['LEGACY2026', 'PRIVATE2026', 'LEGACY2026', 'UNLISTED2026', 'MISSING2026']
  const results = (await batch(codes, '?format=txt&group=true')).json()
  assert.deepEqual(results.map(({ code }) => code), codes)
  assert.deepEqual(results.map(({ status }) => status), [200, 404, 200, 404, 404])
  assert.equal(results[0].txt, 'DAL/W79-001 2\nDAL/W79-002 1')
  assert.deepEqual(results[1].error, results[3].error)
  assert.deepEqual(results[1].error, results[4].error)
  assert.deepEqual((await batch(['DEMO2026'])).json()[0].deck, detail.json())
  assert.equal((await batch(Array(11).fill('DEMO2026'))).statusCode, 400)
  assert.equal((await batch(Array(7).fill('DEMO2026'))).statusCode, 429)
  const charged = (await owner('GET', '/manage/usage')).json().logs
  assert.ok(charged.some(({ charged, route }) => charged === 5 && route === '/api/ws/decks/batch'))
  assert.equal((await get('/api/token/usage')).json().limits.perMinute.used, 10)
  const api = (await get('/api/docs/openapi.json')).json()
  assert.deepEqual(Object.keys(api.paths), specPaths)
  assert.ok(api.paths['/api/ws/decks/batch'].post.requestBody)
  assert.ok(api.paths['/api/ws/decks/{code}'].get.responses[200].content['text/plain'])
  assert.deepEqual(api.components.schemas.PublicDeck.required, ['name', 'code', 'cards', 'author', 'title', 'description'])
  assert.deepEqual(api.components.schemas.PublicDeck.properties.cards.items.required, Object.keys(fixtureCards[0]))
  assert.deepEqual(api.components.schemas.PublicDeck.properties.cards.items.properties.soul.type, ['integer', 'null'])
  assert.equal(api.components.schemas.PublicDeck.properties.cards.items.additionalProperties, false)
  assert.equal(api.components.schemas.PublicDeck.properties.author.additionalProperties, false)
})

test('batch deck queries isolate failures, preserve order, and bound source concurrency in every format', async (t) => {
  const fixtureReader = createFixtureReader()
  const reads = new Map()
  let reading = 0
  let peak = 0
  const app = await setup(t, { reader: {
    async read(code, options) {
      reads.set(code, (reads.get(code) ?? 0) + 1)
      reading += 1
      peak = Math.max(peak, reading)
      try {
        await setTimeout(code === 'DEMO2026' ? 12 : 1)
        if (code === 'UNAVAILABLE2026') throw new Error('Simulated source outage')
        return await fixtureReader.read(code, options)
      } finally { reading -= 1 }
    },
    close: fixtureReader.close,
  } })
  const { plaintext } = await create(app)
  const headers = { authorization: 'Bearer ' + plaintext }
  const codes = ['DEMO2026', 'PRIVATE2026', 'UNAVAILABLE2026', 'DELETED2026', 'TEXT2026', 'MISSING2026', 'UNLISTED2026', 'DEMO2026']
  for (const format of ['json', 'txt', 'card']) {
    reads.clear()
    peak = 0
    const response = await app.inject({ method: 'POST', url: '/api/ws/decks/batch?format=' + format, headers, payload: { codes } })
    assert.equal(response.statusCode, 200)
    const results = response.json()
    assert.deepEqual(results.map(({ code }) => code), codes)
    assert.deepEqual(results.map(({ status }) => status), [200, 404, 503, 404, 200, 404, 404, 200])
    assert.deepEqual(results[0], results[7])
    assert.deepEqual(results[1].error, results[3].error)
    assert.deepEqual(results[1].error, results[5].error)
    assert.deepEqual(results[1].error, results[6].error)
    assert.ok(results.filter(({ status }) => status >= 400).every(({ deck, txt }) => deck === undefined && txt === undefined))
    assert.equal(peak, 4)
    assert.equal(reads.size, 7)
    assert.ok([...reads.values()].every((count) => count === 1))
    const [deleted, privateDeck] = await Promise.all(['DELETED2026', 'PRIVATE2026'].map((code) =>
      fetchWith(app, plaintext, '/api/ws/decks/' + code + '?format=' + format)))
    assert.equal(deleted.statusCode, 404)
    assert.equal(privateDeck.statusCode, 404)
    assert.deepEqual(deleted.json(), { error: results[3].error })
    assert.equal(deleted.body, privateDeck.body)
  }
})

test('card format returns only deck identity and counted card IDs in single and batch queries', async (t) => {
  const app = await setup(t)
  const { plaintext } = await create(app)
  const flags = '&group=true&en=true&rare=true'
  const single = await fetchWith(app, plaintext, '/api/ws/decks/DEMO2026?format=card')
  assert.equal(single.statusCode, 200)
  assert.match(single.headers['content-type'], /^application\/json/)
  assert.deepEqual(single.json(), {
    code: 'DEMO2026', title: '示範牌組',
    cards: [
      { cardId: 'DAL/W79-001', quantity: 2 },
      { cardId: 'DAL/W79-002', quantity: 1 },
      { cardId: 'DAL/W79-003', quantity: 1 },
    ],
  })
  const base = '/api/ws/decks/TEXT2026'
  const exactIds = await fetchWith(app, plaintext, base + '?format=card' + flags)
  assert.deepEqual(exactIds.json(), {
    code: 'TEXT2026', title: null,
    cards: [
      { cardId: 'DAL/W79-001SP', quantity: 2 },
      { cardId: 'DAL/W79-002', quantity: 1 },
      { cardId: 'DAL/W79-001', quantity: 1 },
      { cardId: 'DAL/W79-999', quantity: 1 },
    ],
  })
  const full = await fetchWith(app, plaintext, base)
  const fullWithTxtFlags = await fetchWith(app, plaintext, base + '?format=json' + flags)
  assert.deepEqual(fullWithTxtFlags.json(), full.json())
  const codes = ['DEMO2026', 'PRIVATE2026', 'TEXT2026', 'HIDDEN2026', 'MISSING2026', 'DEMO2026']
  const batch = await app.inject({
    method: 'POST', url: '/api/ws/decks/batch?format=card' + flags,
    headers: { authorization: 'Bearer ' + plaintext }, payload: { codes },
  })
  assert.equal(batch.statusCode, 200)
  const results = batch.json()
  assert.deepEqual(results.map(({ code }) => code), codes)
  assert.deepEqual(results.map(({ status }) => status), [200, 404, 200, 404, 404, 200])
  assert.deepEqual(results[0], { code: 'DEMO2026', status: 200, deck: single.json() })
  assert.deepEqual(results[2].deck, exactIds.json())
  assert.deepEqual(results[5], results[0])
  assert.deepEqual(results[1].error, results[3].error)
  assert.deepEqual(results[1].error, results[4].error)
  assert.deepEqual((await fetchWith(app, plaintext, '/api/token/usage')).json().limits.perMinute.used, 10)

  const spec = (await fetchWith(app, plaintext, '/api/docs/openapi.json')).json()
  const [query, many] = [spec.paths[currentPaths[0]].get, spec.paths[currentPaths[1]].post]
  for (const operation of [query, many]) {
    assert.deepEqual(operation.parameters.find(({ name }) => name === 'format').schema.enum, ['json', 'txt', 'card'])
    assert.ok(operation.responses[200].content['application/json'].examples.card.value)
  }
  assert.deepEqual(spec.components.schemas.DeckCardList.required, ['code', 'title', 'cards'])
})

test('per-token limits, pagination, pause, rotation and revocation', async (t) => {
  let now = Date.UTC(2026, 11, 12, 4)
  const app = await setup(t, { clock: () => now })
  const { owner, plaintext, token } = await create(app, { minute_limit: 1, day_limit: 2 })
  const path = '/api/ws/decks/DEMO2026'
  const burst = await Promise.all(Array.from({ length: 6 }, () => fetchWith(app, plaintext, path)))
  assert.equal(burst.filter(({ statusCode }) => statusCode === 200).length, 1)
  assert.equal(burst.filter(({ statusCode }) => statusCode === 429).length, 5)
  assert.equal(burst.find(({ statusCode }) => statusCode === 429).headers['retry-after'], '60')
  now += 60_000
  assert.equal((await fetchWith(app, plaintext, path)).statusCode, 200)
  const daily = await fetchWith(app, plaintext, path)
  assert.equal(daily.statusCode, 429)
  assert.ok(Number(daily.headers['retry-after']) > 60)
  assert.equal((await fetchWith(app, plaintext, '/api/docs')).statusCode, 200)
  const filtered = (await owner('GET', `/manage/usage?id=${token.id}&result=limited&limit=2`)).json()
  assert.equal(filtered.logs.length, 2)
  const older = (await owner('GET', `/manage/usage?id=${token.id}&result=limited&limit=2&before=${filtered.next}`)).json()
  assert.ok(older.logs.every((log) => !filtered.logs.some(({ id }) => log.id === id)))
  assert.equal((await owner('POST', `/manage/tokens/${token.id}/pause`)).json().token.status, 'paused')
  assert.equal((await fetchWith(app, plaintext, '/api/docs')).statusCode, 401)
  assert.equal((await app.inject({
    method: 'POST', url: '/api/ws/decks/batch', headers: { authorization: 'Bearer ' + plaintext }, payload: { codes: ['DEMO2026'] },
  })).statusCode, 401)
  assert.equal((await owner('POST', `/manage/tokens/${token.id}/resume`)).json().token.status, 'active')
  const rotated = (await owner('POST', `/manage/tokens/${token.id}/rotate`)).json()
  assert.equal((await fetchWith(app, plaintext, path)).statusCode, 401)
  assert.equal((await fetchWith(app, rotated.plaintext, path)).statusCode, 200)
  assert.equal((await owner('POST', `/manage/tokens/${rotated.token.id}/revoke`)).json().token.status, 'revoked')
  assert.equal((await fetchWith(app, rotated.plaintext, '/api/docs/openapi.json')).statusCode, 401)
  assert.ok((await owner('GET', `/manage/tokens/${token.id}/history`)).json().events.some(({ event }) => event === 'rotated'))
})

test('token expiry, storage across restart and source failure', async (t) => {
  let now = Date.UTC(2026, 11, 12, 4)
  const folder = await mkdtemp(join(tmpdir(), 'bottleneko-test-'))
  t.after(() => rm(folder, { force: true, recursive: true }))
  const config = { mode: 'test', origin, passwordHash, tokenEncryptionKey, filename: join(folder, 'platform.sqlite'), clock: () => now }
  const original = await buildApp(config)
  const { plaintext } = await create(original, { expires_at: now + 30_000, minute_limit: 1 })
  assert.equal((await fetchWith(original, plaintext, '/api/ws/decks/DEMO2026')).statusCode, 200)
  await original.close()
  const reopened = await setup(t, config)
  assert.equal((await fetchWith(reopened, plaintext, '/api/ws/decks/DEMO2026')).statusCode, 429)
  now += 30_000
  assert.equal((await fetchWith(reopened, plaintext, '/api/docs')).statusCode, 401)
  const down = await setup(t, { reader: { async read() { throw new Error('offline') }, async close() {} } })
  const next = await create(down)
  assert.equal((await fetchWith(down, next.plaintext, '/api/ws/decks/DEMO2026')).statusCode, 503)
  const live = await setup(t, { mode: 'live', reader: createFixtureReader(), firebaseOwner: createFirebaseOwner(firebaseConfig) })
  assert.equal((await fetchWith(live, next.plaintext, '/api/docs')).statusCode, 401)
})

const applicationData = {
  partner: 'Partner fixture', contact_name: 'Reviewer fixture', contact_email: 'partner@example.test',
  service: 'Deck integration', website: 'https://partner.example.test', purpose: 'Match public deck cards to inventory.',
  daily_estimate: 250,
}

const configureGmail = (owner) => owner('PUT', '/manage/applications/mail', {
  appPassword: 'abcd efgh ijkl mnop',
})

async function verificationProof(app, url = '/onboarding/challenge') {
  const response = await app.inject({ url })
  assert.equal(response.statusCode, 200)
  const challenge = response.json()
  const solution = await solveChallenge({ challenge, deriveKey })
  return Buffer.from(JSON.stringify({ challenge, solution })).toString('base64')
}

test('feedback is recorded once and the bot creates or recovers its linked GitHub issue', async (t) => {
  const syncKey = secret()
  let now = Date.now()
  const app = await setup(t, { feedbackSyncKey: syncKey, clock: () => now })
  const challenge = await verificationProof(app, '/feedback/challenge')
  const payload = { id: randomUUID(), type: '文件勘誤', title: '規格問題 @examples', description: '預期回應欄位不同。', challenge }
  const submit = (values) => app.inject({ method: 'POST', url: '/feedback/submit', payload: values, headers: { origin } })
  const queued = await submit(payload)
  assert.equal(queued.statusCode, 202, queued.body)
  assert.deepEqual(queued.json(), { id: payload.id, status: 'queued' })
  assert.deepEqual((await submit(payload)).json(), queued.json())
  assert.equal((await submit({ ...payload, id: randomUUID() })).statusCode, 409)
  assert.equal((await submit({ ...payload, title: 'bn_live_' + secret() })).json().error.code, 'FEEDBACK_CONTAINS_TOKEN')
  assert.equal((await app.inject({ method: 'POST', url: '/internal/feedback/claim' })).statusCode, 401)

  const workflow = await readFile(new URL('../.github/workflows/publish-developer-feedback.yml', import.meta.url), 'utf8')
  const script = workflow.split("node --input-type=module <<'NODE'\n")[1].split(/\n\s+NODE\s*$/)[0]
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
  let githubIssue
  let creationCount = 0
  let failAcknowledgement = true
  const run = new AsyncFunction('process', 'fetch', 'console', script)
  const mockFetch = async (url, options) => {
    const address = new URL(url)
    if (address.hostname === 'developers.bottleneko.app') {
      if (address.pathname.endsWith('/complete') && failAcknowledgement) return Response.json({}, { status: 503 })
      const response = await app.inject({
        method: options.method, url: address.pathname, headers: options.headers,
        ...(options.body ? { payload: options.body } : {}),
      })
      return new Response(response.statusCode === 204 ? null : response.payload, { status: response.statusCode })
    }
    assert.equal(address.hostname, 'api.github.com')
    if (options.method === 'POST') {
      creationCount++
      const body = JSON.parse(options.body)
      assert.match(body.body, /預期回應欄位不同。/)
      assert.ok(!body.title.includes('@examples'))
      githubIssue = { number: 42, user: { login: 'bottleneko-developer-feedback[bot]' }, ...body }
      return Response.json(githubIssue, { status: 201 })
    }
    assert.equal(address.searchParams.get('state'), 'all')
    return Response.json([githubIssue])
  }
  const bot = { env: { FEEDBACK_SYNC_KEY: syncKey, GITHUB_TOKEN: 'fixture', GITHUB_REPOSITORY: 'BottleNekoTCG/BottleNeko-for-Developers' } }
  await assert.rejects(run(bot, mockFetch, { log() {} }), /Feedback queue returned HTTP 503/)
  now += 10 * 60_000
  failAcknowledgement = false
  await run(bot, mockFetch, { log() {} })
  assert.equal(creationCount, 1)
  const receipt = await app.inject({ url: '/feedback/receipts/' + payload.id })
  assert.deepEqual(receipt.json(), {
    id: payload.id, status: 'published', issueUrl: 'https://github.com/BottleNekoTCG/BottleNeko-for-Developers/issues/42',
  })
})

test('anonymous feedback immediately publishes with a GitHub App and reconciles uncertain delivery', async (t) => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const slug = 'bottleneko-developer-feedback'
  let now = Date.now()
  let uncertain = true
  let firstIssue
  let issuesCreated = 0
  const githubFeedback = await createGithubFeedbackPublisher({
    appId: 29, installationId: 30, slug, privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    async fetch(url, options) {
      const address = new URL(url)
      assert.equal(address.origin, 'https://api.github.com')
      if (address.pathname === '/app/installations/30/access_tokens') {
        assert.match(options.headers.authorization, /^bearer [\w.-]+$/i)
        return Response.json({ token: 'ghs_' + 'a'.repeat(36), expires_at: new Date(now + 3600_000).toISOString() })
      }
      assert.equal(address.pathname, '/repos/BottleNekoTCG/BottleNeko-for-Developers/issues')
      assert.equal(options.headers.authorization, 'token ghs_' + 'a'.repeat(36))
      if (options.method === 'GET') return Response.json([firstIssue])
      issuesCreated++
      const { title, body } = JSON.parse(options.body)
      const issue = { number: 100 + issuesCreated, title, body, user: { login: slug + '[bot]' } }
      if (uncertain) {
        uncertain = false
        firstIssue = issue
        throw Error('simulated lost response after remote creation')
      }
      return Response.json(issue, { status: 201 })
    },
  })
  const syncKey = secret()
  const app = await setup(t, { githubFeedback, feedbackSyncKey: syncKey, clock: () => now })
  const submit = (item) => app.inject({
    method: 'POST', url: '/feedback/submit', headers: { origin }, payload: item,
  })
  const item = {
    id: randomUUID(), title: '回應規格', type: '文件勘誤', description: '核對回饋發佈流程。',
    challenge: await verificationProof(app, '/feedback/challenge'),
  }
  const response = await submit(item)
  assert.equal(response.statusCode, 202, response.body)
  assert.equal(response.json().status, 'queued')
  assert.equal(firstIssue.number, 101)
  assert.equal(issuesCreated, 1)
  now += 61_000
  const recovered = await submit(item)
  assert.equal(recovered.statusCode, 201, recovered.body)
  assert.match(recovered.json().issueUrl, /\/issues\/101$/)
  assert.equal(issuesCreated, 1)

  const direct = await submit({ ...item, id: randomUUID(), challenge: await verificationProof(app, '/feedback/challenge') })
  assert.equal(direct.statusCode, 201, direct.body)
  assert.match(direct.json().issueUrl, /\/issues\/102$/)
  assert.equal(issuesCreated, 2)
  const fallback = await app.inject({
    method: 'POST', url: '/internal/feedback/claim', headers: { authorization: 'Bearer ' + syncKey },
  })
  assert.equal(fallback.statusCode, 204)
})

async function startVerification(app, email, credential, challenge = null) {
  return app.inject({
    method: 'POST', url: '/onboarding/verification',
    headers: { origin, ...(credential ? { authorization: 'Invite ' + credential } : {}) },
    payload: { email, challenge: challenge ?? await verificationProof(app) },
  })
}

async function verifiedSubmission(app, received, application, credential) {
  const response = await startVerification(app, application.contact_email, credential)
  assert.equal(response.statusCode, 201, response.body)
  return { application, verificationId: response.json().verificationId, verificationCode: received.at(-1).code, legalVersion }
}

test('commercial application needs disclosure and a single approval and then supports all formats', async (t) => {
  const codes = []
  const approvals = []
  const app = await setup(t, { applicationMail: {
    async verify() {},
    async sendVerification(_password, mail) { codes.push(mail) },
    async send(_password, mail) { approvals.push(mail) },
  } })
  const owner = await admin(app)
  await configureGmail(owner)
  assert.equal((await owner('POST', '/manage/tokens', { ...defaultToken, commercial: true })).statusCode, 400)
  const proof = await verifiedSubmission(app, codes, { ...applicationData, commercial: true })
  const submit = (payload) => app.inject({ method: 'POST', url: '/onboarding/application', headers: { origin }, payload })
  assert.equal((await submit(proof)).json().error.code, 'COMMERCIAL_DETAILS_REQUIRED')
  const details = 'Search after a customer submits a public deck. Compare store inventory during that request.'
  assert.equal((await submit({ ...proof, application: { ...proof.application, commercial_details: details } })).statusCode, 201)
  const { id, submission } = (await owner('GET', '/manage/applications')).json().applications[0]
  assert.equal(submission.commercial_details, details)
  assert.equal((await owner('POST', '/manage/applications/' + id + '/approve', { ...defaultToken, purpose: '' })).json().error.code, 'COMMERCIAL_PURPOSE_REQUIRED')
  assert.equal(approvals.length, 0)
  const issued = await owner('POST', '/manage/applications/' + id + '/approve', defaultToken)
  assert.equal(issued.statusCode, 201, issued.body)
  const { token, plaintext } = issued.json()
  assert.equal(token.commercial, 1)
  assert.equal(token.label, applicationData.service)
  assert.equal(approvals[0].service, applicationData.service)
  assert.equal(approvals[0].commercialApproval.service, applicationData.service)
  assert.equal(approvals[0].commercialApproval.purpose, defaultToken.purpose)
  assert.equal(approvals[0].legalUrl, origin + '/legal/' + legalVersion + '/api-usage')
  const formats = ['json', 'txt', 'card']
  assert.deepEqual(approvals[0].commercialApproval.formats, formats)
  const path = '/api/ws/decks/DEMO2026'
  for (const format of formats) {
    const single = await fetchWith(app, plaintext, path + '?format=' + format)
    assert.equal(single.statusCode, 200)
    const batch = await app.inject({
      method: 'POST', url: '/api/ws/decks/batch?format=' + format,
      headers: { authorization: 'Bearer ' + plaintext }, payload: { codes: ['DEMO2026'] },
    })
    assert.equal(batch.statusCode, 200)
    const result = batch.json()[0]
    if (format === 'txt') assert.equal(result.txt, single.body)
    else assert.deepEqual(result.deck, single.json())
  }
  assert.equal((await fetchWith(app, plaintext, '/api/token/usage')).json().limits.perDay.used, 6)
  const expected = (await fetchWith(app, plaintext, path + '?format=json')).json()
  assert.ok(Object.hasOwn(expected, 'author'))
  assert.deepEqual((await fetchWith(app, plaintext, path)).json(), expected)
  const docs = (await fetchWith(app, plaintext, '/api/docs')).json()
  assert.deepEqual(docs.operations[0].parameters.find(({ name }) => name === 'format').schema.enum, formats)
  const spec = (await fetchWith(app, plaintext, '/api/docs/openapi.json')).json()
  assert.deepEqual(Object.keys(spec.paths[currentPaths[0]].get.responses[200].content), ['application/json', 'text/plain'])
  assert.ok(spec.components.schemas.PublicDeck)
  const rpc = async (method, params) => {
    const response = await app.inject({
      method: 'POST', url: '/mcp', headers: {
        host: new URL(origin).host, authorization: 'Bearer ' + plaintext, accept: 'application/json, text/event-stream',
      },
      payload: { jsonrpc: '2.0', id: 1, method, params },
    })
    assert.equal(response.statusCode, 200, response.body)
    const event = response.body.split('\n').find((line) => line.startsWith('data: '))
    return JSON.parse(event ? event.slice(6) : response.body)
  }
  const tools = (await rpc('tools/list', {})).result.tools
  assert.deepEqual(tools[0].inputSchema.properties.format.enum, formats)
  const txt = await rpc('tools/call', { name: 'query_ws_deck', arguments: { code: 'DEMO2026', format: 'txt' } })
  assert.match(txt.result.structuredContent.txt, /DAL\/W79-001/)
  const batch = await rpc('tools/call', { name: 'query_ws_decks', arguments: { codes: ['DEMO2026'] } })
  assert.deepEqual(batch.result.structuredContent.results[0].deck, expected)
  const guide = await rpc('tools/call', { name: 'get_developer_guide', arguments: {} })
  assert.match(guide.result.structuredContent.text, /format=json.*format=txt.*format=card/)
  const replacement = (await owner('POST', '/manage/tokens/' + token.id + '/rotate')).json()
  assert.equal(replacement.token.commercial, 1)
  assert.deepEqual((await fetchWith(app, replacement.plaintext, path + '?format=json')).json(), expected)
})

test('verified submissions send separate applicant and owner emails with application details and dedupe duplicate forms', async (t) => {
  const receivedCodes = []
  const envelope = []
  const reviewEmail = 'owner@example.test'
  let finishBoth
  const bothSent = new Promise((resolve) => { finishBoth = resolve })
  const smtp = createApplicationMail({
    createTransport: () => ({
      async sendMail(message) {
        envelope.push(message)
        if (envelope.length === 2) finishBoth()
        return { accepted: [message.to.address], messageId: message.messageId }
      },
    }),
  })
  const app = await setup(t, { applicationReviewEmail: reviewEmail, applicationMail: {
    async verify() {},
    async sendVerification(_password, mail) { receivedCodes.push(mail) },
    sendSubmission: smtp.sendSubmission,
  } })
  const owner = await admin(app)
  await configureGmail(owner)
  const details = 'Show matching store inventory. Discard the data after the request.'
  const application = { ...applicationData, commercial: true, commercial_details: details }
  const proof = await verifiedSubmission(app, receivedCodes, application)
  assert.equal(envelope.length, 0)
  const submit = (payload) => app.inject({ method: 'POST', url: '/onboarding/application', headers: { origin }, payload })
  assert.equal((await submit(proof)).statusCode, 201)
  await bothSent
  assert.equal((await submit(proof)).statusCode, 400)
  const duplicate = await verifiedSubmission(app, receivedCodes, application)
  const existing = await submit(duplicate)
  assert.equal(existing.statusCode, 200)
  assert.deepEqual(existing.json(), { status: 'already_pending' })
  assert.equal(envelope.length, 2)
  const [receipt, notice] = envelope
  assert.equal(receipt.to.address, application.contact_email)
  assert.equal(notice.to.address, reviewEmail)
  assert.notEqual(receipt.messageId, notice.messageId)
  for (const message of envelope) {
    assert.equal(message.from.address, applicationSender)
    assert.ok(message.text.includes(application.service))
    assert.ok(message.text.includes(application.purpose))
    assert.ok(message.text.includes(details))
    assert.ok(message.text.includes(legalVersion))
    assert.ok(!message.text.includes('/claim#'))
  }
  assert.ok(!receipt.text.includes('/admin/'))
  assert.ok(notice.text.includes(origin + '/admin/applications'))
  const rows = (await owner('GET', '/manage/applications')).json().applications
  assert.equal(rows.length, 1)
  assert.equal(rows[0].submission_mail.applicant.status, 'sent')
  assert.equal(rows[0].submission_mail.owner.status, 'sent')
})

test('verified aliases and invitations cannot duplicate a pending or approved application', async (t) => {
  let now = Date.UTC(2026, 11, 14, 4)
  const codes = []
  const app = await setup(t, { clock: () => now, applicationMail: {
    async verify() {},
    async sendVerification(_password, value) { codes.push(value) },
    async send() {},
  } })
  const owner = await admin(app)
  await configureGmail(owner)
  async function apply(application, credential) {
    const payload = await verifiedSubmission(app, codes, application, credential)
    if (credential) return useInvite(app, credential, payload)
    return app.inject({ method: 'POST', url: '/onboarding/application', headers: { origin }, payload })
  }

  const first = { ...applicationData, contact_email: 'pa.rtner+original@gmail.com' }
  const alias = { ...first, contact_email: 'partner+second@googlemail.com' }
  assert.equal((await apply(first)).statusCode, 201)
  const original = (await owner('GET', '/manage/applications')).json().applications[0]
  assert.deepEqual((await apply({ ...alias, service: 'Ｄｅｃｋ  ＩＮＴＥＧＲＡＴＩＯＮ', website: '' })).json(), { status: 'already_pending' })
  const credential = await invite(owner)
  const renamed = { ...alias, service: 'Deck importer', website: 'http://www.partner.example.test/?utm_source=example#home' }
  assert.deepEqual((await apply(renamed, credential)).json(), { status: 'already_pending' })
  assert.equal((await useInvite(app, credential)).json().status, 'invited')
  assert.equal((await startVerification(app, alias.contact_email)).statusCode, 429)
  now += 15 * 60_000

  const approval = await owner('POST', `/manage/applications/${original.id}/approve`, defaultToken)
  assert.equal(approval.statusCode, 201, approval.body)
  const { token } = approval.json()
  assert.deepEqual((await apply(renamed)).json(), { status: 'already_approved' })
  assert.equal((await owner('POST', `/manage/tokens/${token.id}/pause`)).statusCode, 200)
  assert.deepEqual((await apply(renamed)).json(), { status: 'already_approved' })
  assert.equal((await apply({ ...alias, service: 'Other Deck App', website: 'https://partner.example.test/other' })).statusCode, 201)
  assert.equal((await apply({ ...renamed, contact_email: 'another@example.test' })).statusCode, 201)
  assert.equal((await owner('GET', '/manage/dashboard')).json().tokens.length, 1)
  assert.equal((await owner('POST', `/manage/tokens/${token.id}/revoke`)).statusCode, 200)
  now += 15 * 60_000
  assert.equal((await apply(renamed, credential)).statusCode, 201)
})

test('legacy token labels stay intact while claims and mail use the submitted application name', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'bottleneko-names-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const filename = join(folder, 'platform.sqlite')
  const store = openStore(filename, { mode: 'test', retentionDays: 30, tokenEncryptionKey })
  try {
    const proof = store.startEmailVerification({
      challenge: randomUUID(), email: applicationData.contact_email, invitationHash: null, code: '123456',
    })
    store.markVerificationSent(proof.id)
    assert.equal(store.submitVerifiedApplication(proof.id, '123456', null, applicationData, legalVersion), 'pending')
    const [{ id }] = store.listApplications()
    const issued = store.approveApplication(id, defaultToken)
    const db = new Database(filename)
    try {
      db.prepare('UPDATE tokens SET label = ? WHERE id = ?').run('Historical label', issued.token.id)
    } finally { db.close() }
    assert.equal(store.edit(issued.token.id, defaultToken).label, 'Historical label')
    const delivery = store.beginDelivery(id)
    assert.equal(delivery.service, applicationData.service)
    store.finishDelivery(id, delivery.attempt, true)
    assert.equal(store.claimApplication(delivery.code).applicationName, applicationData.service)
    const manual = store.create(defaultToken)
    assert.equal(store.edit(manual.token.id, { ...defaultToken, label: 'Manual label' }).label, 'Manual label')
  } finally { store.close() }
})

test('approval rejects a historical duplicate inside the issuance transaction', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'bottleneko-duplicate-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const filename = join(folder, 'platform.sqlite')
  const store = openStore(filename, { mode: 'test', retentionDays: 30, tokenEncryptionKey })
  try {
    function apply(submission) {
      const proof = store.startEmailVerification({
        challenge: randomUUID(), email: submission.contact_email, invitationHash: null, code: '123456',
      })
      store.markVerificationSent(proof.id)
      assert.equal(store.submitVerifiedApplication(proof.id, '123456', null, submission, legalVersion), 'pending')
      return store.listApplications().find((row) => row.submission.service === submission.service).id
    }
    const original = apply(applicationData)
    const second = apply({ ...applicationData, service: 'Historical duplicate', website: '' })
    const db = new Database(filename)
    try {
      db.prepare('UPDATE partner_applications SET submission = ? WHERE id = ?').run(JSON.stringify(applicationData), second)
    } finally { db.close() }
    assert.ok(store.approveApplication(original, defaultToken).token)
    assert.deepEqual(store.approveApplication(second, defaultToken), { alreadyIssued: true })
  } finally { store.close() }
})

test('lost token reissue is owner-only, preserves quota, and retries delivery without rotating twice', async (t) => {
  const attempts = []
  const codes = []
  const app = await setup(t, {
    clock: () => Date.UTC(2026, 11, 14, 4),
    applicationMail: {
      async verify() {},
      async sendVerification(_password, value) { codes.push(value) },
      async send(_password, value) {
        attempts.push(value)
        if (attempts.length === 2) throw new Error('simulated Gmail outage')
      },
    },
  })
  const owner = await admin(app)
  await configureGmail(owner)
  const post = (url, payload) => app.inject({ method: 'POST', url, headers: { origin }, payload })
  const proof = await verifiedSubmission(app, codes, applicationData)
  assert.equal((await post('/onboarding/application', proof)).statusCode, 201)
  const { id } = (await owner('GET', '/manage/applications')).json().applications[0]
  const path = '/manage/applications/' + id
  const { token, plaintext } = (await owner('POST', path + '/approve', { ...defaultToken, contact: 'edited@example.test', minute_limit: 1 })).json()
  const body = { tokenId: token.id }
  assert.equal((await post(path + '/reissue', body)).statusCode, 401)
  assert.equal((await owner('POST', path + '/reissue', body)).statusCode, 409)

  const claim = (message) => post('/onboarding/claim', { code: new URL(message.claimUrl).hash.slice(1) })
  assert.deepEqual((await claim(attempts[0])).json().token, plaintext)
  const deckPath = '/api/ws/decks/DEMO2026?format=card'
  assert.equal((await fetchWith(app, plaintext, deckPath)).statusCode, 200)

  const reissues = await Promise.all([owner('POST', path + '/reissue', body), owner('POST', path + '/reissue', body)])
  assert.deepEqual(reissues.map(({ statusCode }) => statusCode).sort(), [200, 409])
  assert.deepEqual(reissues.find(({ statusCode }) => statusCode === 200).json(), { delivery: 'failed' })
  assert.equal((await fetchWith(app, plaintext, '/api/docs')).statusCode, 401)
  assert.equal((await claim(attempts[0])).statusCode, 404)
  assert.equal((await owner('POST', path + '/email')).json().delivery, 'sent')
  assert.equal(attempts[2].claimUrl, attempts[1].claimUrl)
  assert.equal(attempts[2].to, applicationData.contact_email)
  assert.equal(attempts[2].reissued, true)
  const replacement = (await claim(attempts[2])).json().token
  assert.notEqual(replacement, plaintext)
  assert.equal((await claim(attempts[2])).statusCode, 404)
  assert.equal((await fetchWith(app, replacement, '/api/token/usage')).json().limits.perDay.used, 1)
  assert.equal((await fetchWith(app, replacement, deckPath)).statusCode, 429)
  assert.equal((await owner('GET', '/manage/dashboard')).json().tokens.filter(({ status }) => status === 'active').length, 1)
})

test('the mail transport identifies a reissued link separately from the original delivery', async () => {
  const envelope = []
  const smtp = createApplicationMail({
    createTransport: () => ({
      async sendMail(message) {
        envelope.push(message)
        return { accepted: [message.to.address], messageId: message.messageId }
      },
    }),
  })
  const original = {
    id: randomUUID(), to: 'developer@example.test', expiresAt: Date.UTC(2026, 11, 16, 4),
    service: applicationData.service, claimUrl: origin + '/claim#first-fixture', docsUrl: origin + '/docs',
  }
  const replacement = { ...original, claimUrl: origin + '/claim#replacement-fixture', reissued: true }
  await smtp.send('mail-fixture', original)
  await smtp.send('mail-fixture', replacement)
  await smtp.send('mail-fixture', replacement)
  await smtp.sendRecovery('mail-fixture', replacement)
  for (const { text } of envelope) {
    assert.ok(text.includes('應用名稱｜' + applicationData.service))
    assert.match(text, /換發 token.*原申請的應用名稱.*驗證原聯絡信箱/)
  }
  const [approved, reissued, retried] = envelope
  assert.notEqual(approved.messageId, reissued.messageId)
  assert.equal(reissued.messageId, retried.messageId)
  assert.equal(reissued.subject, 'BottleNeko API token 已換發')
  assert.match(reissued.text, /舊 token 已失效/)
})

test('self-service recovery verifies the original inbox and atomically rotates on one successful claim', async (t) => {
  let now = Date.UTC(2026, 11, 14, 4)
  const codes = []
  const notifications = []
  const approvals = []
  const app = await setup(t, {
    clock: () => now, applicationReviewEmail: 'owner@example.test',
    applicationMail: {
      async verify() {},
      async sendVerification(_password, value) { codes.push(value) },
      async send(_password, value) { approvals.push(value) },
      async sendRecovery(_password, value) { notifications.push(value) },
    },
  })
  const owner = await admin(app)
  await configureGmail(owner)
  const post = (url, payload) => app.inject({ method: 'POST', url, headers: { origin }, payload })
  const signup = await verifiedSubmission(app, codes, applicationData)
  assert.equal((await post('/onboarding/recovery', {
    email: applicationData.contact_email, service: applicationData.service,
    verificationId: signup.verificationId, verificationCode: signup.verificationCode,
  })).statusCode, 400)
  assert.equal((await post('/onboarding/application', signup)).statusCode, 201)
  const getRecord = async () => (await owner('GET', '/manage/applications')).json().applications[0]
  const path = '/manage/applications/' + (await getRecord()).id
  const expiresAt = now + 24 * 60 * 60_000
  const issued = (await owner('POST', path + '/approve', {
    ...defaultToken, contact: 'admin-edited@example.test', expires_at: expiresAt, minute_limit: 1,
  })).json()
  assert.equal(issued.delivery, 'sent')
  const { token, plaintext } = issued
  assert.notEqual(defaultToken.label, applicationData.service)
  assert.equal(token.label, applicationData.service)
  assert.equal(approvals[0].service, applicationData.service)
  const edit = await owner('PUT', '/manage/tokens/' + token.id, {
    ...defaultToken, label: 'old admin override', expires_at: expiresAt, minute_limit: 1, day_limit: 501,
  })
  assert.equal(edit.json().token.label, applicationData.service)
  assert.equal(edit.json().token.day_limit, 501)
  assert.equal((await fetchWith(app, plaintext, '/api/developer')).json().label, applicationData.service)
  const recoveryPath = '/onboarding/recovery'
  async function proofFor(email = applicationData.contact_email, service = applicationData.service) {
    const result = await post('/onboarding/verification', { email, challenge: await verificationProof(app), purpose: 'recovery' })
    assert.equal(result.statusCode, 201, result.body)
    assert.equal(codes.at(-1).recovery, true)
    return { email, service, verificationId: result.json().verificationId, verificationCode: codes.at(-1).code }
  }

  const unrelated = await post(recoveryPath, await proofFor('unrelated@example.test'))
  assert.equal(unrelated.statusCode, 202)
  assert.equal(notifications.length, 0)
  const proof = await proofFor()
  assert.equal((await post('/onboarding/application', { ...signup, verificationId: proof.verificationId, verificationCode: proof.verificationCode })).statusCode, 400)
  const received = await post(recoveryPath, proof)
  assert.equal(received.statusCode, 202)
  assert.deepEqual(received.json(), unrelated.json())
  assert.equal((await post(recoveryPath, proof)).statusCode, 400)
  assert.equal((await fetchWith(app, plaintext, '/api/docs')).statusCode, 200)
  assert.equal(notifications.length, 1)
  const firstLink = notifications[0]
  assert.equal(firstLink.to, applicationData.contact_email)
  assert.equal(firstLink.expiresAt, now + 60 * 60_000)
  assert.equal((await post(recoveryPath, await proofFor())).statusCode, 202)
  assert.equal(notifications.length, 1)

  const claim = (mail) => post('/onboarding/claim', { code: new URL(mail.claimUrl).hash.replace(/^#(?:recover:)?/, '') })
  assert.equal((await owner('POST', `/manage/tokens/${token.id}/pause`)).statusCode, 200)
  assert.equal((await claim(firstLink)).statusCode, 404)
  assert.equal((await owner('POST', `/manage/tokens/${token.id}/resume`)).statusCode, 200)
  const deckPath = '/api/ws/decks/DEMO2026?format=card'
  assert.equal((await fetchWith(app, plaintext, deckPath)).statusCode, 200)
  const claims = await Promise.all([claim(firstLink), claim(firstLink)])
  assert.deepEqual(claims.map(({ statusCode }) => statusCode).sort(), [200, 404])
  const claimed = claims.find(({ statusCode }) => statusCode === 200).json()
  assert.equal(claimed.applicationName, applicationData.service)
  const replacement = claimed.token
  assert.notEqual(replacement, plaintext)
  assert.equal((await claim(approvals[0])).statusCode, 404)
  assert.equal((await fetchWith(app, plaintext, '/api/docs')).statusCode, 401)
  assert.equal((await fetchWith(app, replacement, '/api/docs')).statusCode, 200)
  const usage = (await fetchWith(app, replacement, '/api/token/usage')).json()
  assert.equal(usage.limits.perDay.used, 1)
  assert.equal(usage.token.expiresAt, new Date(expiresAt).toISOString())
  assert.equal((await fetchWith(app, replacement, deckPath)).statusCode, 429)
  const replaced = (await owner('GET', '/manage/dashboard')).json().tokens.filter(({ status }) => status === 'active')
  assert.equal(replaced.length, 1)
  assert.equal(replaced[0].used_today, 1)
  assert.equal(replaced[0].application_name, applicationData.service)
  assert.equal(replaced[0].label, applicationData.service)
  const afterRotation = await owner('PUT', '/manage/tokens/' + replaced[0].id, { ...defaultToken, expires_at: expiresAt })
  assert.equal(afterRotation.json().token.label, applicationData.service)
  const audit = (await owner('GET', `/manage/tokens/${replaced[0].id}/history`)).json().events
  assert.ok(audit.some(({ event }) => event === 'application_token_self_reissued'))

  now += 15 * 60_000
  assert.equal((await post(recoveryPath, await proofFor())).statusCode, 202)
  const laterLink = notifications[1]
  assert.notEqual(laterLink.claimUrl, firstLink.claimUrl)
  now = laterLink.expiresAt
  assert.equal((await claim(laterLink)).statusCode, 404)
  assert.equal((await fetchWith(app, replacement, '/api/docs')).statusCode, 200)
  assert.equal((await post(recoveryPath, await proofFor())).statusCode, 202)
  assert.equal(notifications.length, 3)
  assert.equal((await owner('POST', `/manage/tokens/${replaced[0].id}/revoke`)).statusCode, 200)
  assert.equal((await claim(notifications[2])).statusCode, 404)
})

test('submission mail retries a failed audience without resending one already delivered', () => {
  let now = Date.UTC(2026, 11, 14)
  const store = openStore(':memory:', { mode: 'test', retentionDays: 30, tokenEncryptionKey, clock: () => now })
  try {
    const { id } = store.startEmailVerification({
      challenge: 'receipt-test', email: applicationData.contact_email, invitationHash: null, code: '123456',
    })
    store.markVerificationSent(id)
    assert.equal(store.submitVerifiedApplication(id, '123456', null, applicationData, legalVersion), 'pending')
    const applicant = store.claimSubmissionMail()
    assert.equal(applicant.audience, 'applicant')
    assert.equal(store.listApplications()[0].submission_mail.applicant.status, 'sending')
    store.finishSubmissionMail(applicant, false)
    const owner = store.claimSubmissionMail()
    assert.equal(owner.audience, 'owner')
    store.finishSubmissionMail(owner, true)
    assert.equal(store.claimSubmissionMail(), null)
    now += 60_000
    const retry = store.claimSubmissionMail()
    assert.equal(retry.audience, 'applicant')
    assert.notEqual(retry.lease, applicant.lease)
    store.finishSubmissionMail(applicant, true)
    assert.equal(store.listApplications()[0].submission_mail.applicant.status, 'sending')
    store.finishSubmissionMail(retry, true)
    assert.equal(store.claimSubmissionMail(), null)
  } finally { store.close() }
})

test('application retention uses submission, closure and the last token end time', () => {
  const day = 86_400_000
  const submittedAt = Date.UTC(2028, 0, 1)
  let now = submittedAt
  const store = openStore(':memory:', { mode: 'test', retentionDays: 30, tokenEncryptionKey, clock: () => now })
  try {
    const apply = (service) => {
      const proof = store.startEmailVerification({ challenge: service, email: applicationData.contact_email, invitationHash: null, code: '123456' })
      store.markVerificationSent(proof.id)
      const result = store.submitVerifiedApplication(proof.id, '123456', null, { ...applicationData, service, website: '' }, legalVersion)
      assert.equal(result, 'pending')
      return store.listApplications().find((row) => row.submission?.service === service).id
    }
    const pending = apply('Pending')
    const rejected = apply('Rejected')
    const withdrawn = apply('Withdrawn')
    const approved = apply('Approved')
    const revoked = apply('Revoked token')
    const approvedToken = store.approveApplication(approved, defaultToken).token
    const revokedToken = store.approveApplication(revoked, defaultToken).token
    now += 10 * day
    store.closeApplication(rejected, 'rejected')
    store.closeApplication(withdrawn, 'revoked')
    assert.equal(store.listApplications().find((row) => row.id === withdrawn).status, 'withdrawn')
    store.change(revokedToken.id, 'revoke')
    const replacement = store.change(approvedToken.id, 'rotate').token
    const leapDayInTaipei = Date.UTC(2028, 1, 28, 16)
    assert.ok(store.edit(replacement.id, { ...defaultToken, expires_at: leapDayInTaipei }))
    const ids = () => new Set(store.listApplications().map(({ id }) => id))
    now = submittedAt + 90 * day - 1
    store.prune()
    assert.ok(ids().has(pending))
    now++
    store.prune()
    assert.deepEqual(ids(), new Set([rejected, withdrawn, approved, revoked]))
    now = submittedAt + 100 * day
    store.prune()
    assert.deepEqual(ids(), new Set([approved, revoked]))
    now = Date.UTC(2029, 0, 11)
    store.prune()
    assert.deepEqual(ids(), new Set([approved]))
    const anniversaryInTaipei = Date.UTC(2029, 1, 27, 16)
    now = anniversaryInTaipei - 1
    store.prune()
    assert.ok(ids().has(approved))
    now++
    store.prune()
    assert.deepEqual(store.listApplications(), [])
    assert.deepEqual(store.overview().tokens, [])
    assert.equal(store.revealToken(approvedToken.id), null)
    assert.equal(store.revealToken(replacement.id), null)
  } finally { store.close() }
})

test('OAuth notices are versioned independently of earlier developer agreements', async (t) => {
  const app = await setup(t)
  for (const [id, notice] of [
    ['terms', '貓罐子登入與帳號授權'],
    ['api-usage', '個人列表每頁計一次查詢'],
    ['privacy', '按應用及權限分別撤銷'],
  ]) {
    const current = await app.inject({ url: '/legal/' + id })
    assert.equal(current.headers.location, '/legal/' + legalVersion + '/' + id)
    const published = await app.inject({ url: '/legal/2026-12-18/' + id })
    const previous = await app.inject({ url: '/legal/2026-12-14-3/' + id })
    assert.equal(published.statusCode, 200)
    assert.equal(previous.statusCode, 200)
    assert.ok(published.body.includes(notice))
    assert.ok(!previous.body.includes(notice))
    assert.ok(!previous.body.includes('/legal/2026-12-18/'))
  }
})

test('public application verifies human challenge and inbox before approval and delivers one token claim', async (t) => {
  const attempts = []
  const codes = []
  const app = await setup(t, { applicationMail: {
    async verify(value) { assert.equal(value, 'abcdefghijklmnop') },
    async sendVerification(value, message) {
      assert.equal(value, 'abcdefghijklmnop')
      codes.push(message)
    },
    async send(value, message) {
      assert.equal(value, 'abcdefghijklmnop')
      attempts.push(message)
      if (attempts.length === 1) throw new Error('temporary SMTP failure')
    },
  } })
  const owner = await admin(app)
  const post = (url, payload) => app.inject({ method: 'POST', url, headers: { origin }, payload })
  assert.equal((await app.inject({ url: '/onboarding/challenge' })).statusCode, 503)
  assert.equal((await post('/onboarding/application', applicationData)).statusCode, 400)
  assert.deepEqual((await configureGmail(owner)).json(), { configured: true, sender: 'bottleneko2021@gmail.com' })
  assert.equal((await owner('POST', '/manage/applications/mail/check')).json().reachable, true)
  assert.equal((await startVerification(app, applicationData.contact_email, null, 'untrusted')).statusCode, 400)
  assert.equal(codes.length, 0)
  const challenge = await verificationProof(app)
  assert.equal((await startVerification(app, applicationData.contact_email, null, challenge)).statusCode, 201)
  assert.equal((await startVerification(app, applicationData.contact_email, null, challenge)).statusCode, 400)
  assert.equal(codes.length, 1)
  for (const email of ['partner@example.test', 'Partner@example.test']) {
    const proof = await verifiedSubmission(app, codes, { ...applicationData, contact_email: email })
    assert.equal((await post('/onboarding/application', { ...proof, legalVersion: undefined })).json().error.code, 'LEGAL_ACCEPTANCE_REQUIRED')
    assert.equal((await post('/onboarding/application', { ...proof, legalVersion: '2020-01-01' })).json().error.code, 'LEGAL_VERSION_MISMATCH')
    const invalidCode = proof.verificationCode === '000000' ? '000001' : '000000'
    assert.equal((await post('/onboarding/application', { ...proof, verificationCode: invalidCode })).statusCode, 400)
    assert.equal((await post('/onboarding/application', { ...proof, application: { ...proof.application, contact_email: 'other@example.test' } })).statusCode, 400)
    const submitted = await post('/onboarding/application', proof)
    assert.equal(submitted.statusCode, email === applicationData.contact_email ? 201 : 200)
    assert.deepEqual(submitted.json(), { status: email === applicationData.contact_email ? 'pending' : 'already_pending' })
    assert.equal((await post('/onboarding/application', proof)).statusCode, 400)
  }
  assert.equal((await app.inject({ url: '/manage/applications' })).statusCode, 401)
  let state = (await owner('GET', '/manage/applications')).json()
  assert.equal(state.applications.length, 1)
  assert.equal(state.mail.configured, true)
  assert.ok(state.applications[0].email_verified_at)
  assert.equal(state.applications[0].legal_version, legalVersion)
  assert.equal(state.applications[0].legal_accepted_at, state.applications[0].submitted_at)
  assert.equal(state.applications[0].delivery_status, null)
  const path = '/manage/applications/' + state.applications[0].id
  assert.equal((await owner('POST', path + '/email')).statusCode, 409)
  assert.equal(attempts.length, 0)
  const approval = await owner('POST', path + '/approve', { ...defaultToken, contact: 'edited@example.test' })
  assert.equal(approval.statusCode, 201)
  assert.equal(approval.json().delivery, 'failed')
  assert.equal((await owner('POST', path + '/approve', defaultToken)).statusCode, 409)
  assert.equal((await owner('POST', path + '/email')).json().delivery, 'sent')
  assert.equal((await owner('POST', path + '/email')).json().delivery, 'sent')
  assert.equal(attempts.length, 2)
  assert.equal(attempts[0].claimUrl, attempts[1].claimUrl)
  assert.equal(attempts[1].to, 'partner@example.test')
  assert.ok(!attempts[1].claimUrl.includes(approval.json().plaintext))
  const beforeClaim = (await owner('GET', '/manage/applications')).json().applications[0]
  assert.equal(beforeClaim.delivery_status, 'sent')
  const code = new URL(attempts[1].claimUrl).hash.slice(1)
  const results = await Promise.all([post('/onboarding/claim', { code }), post('/onboarding/claim', { code })])
  assert.deepEqual(results.map(({statusCode}) => statusCode).sort(), [200, 404])
  assert.equal(results.find(({statusCode}) => statusCode === 200).json().token, approval.json().plaintext)
  state = (await owner('GET', '/manage/applications')).json()
  assert.equal(state.applications[0].delivery_status, 'claimed')
  assert.ok(!JSON.stringify(state).includes(code))
})

test('an undelivered, expired, or repeatedly mistyped code cannot submit an application', async (t) => {
  let now = Date.UTC(2026, 11, 12, 4)
  let available = false
  const codes = []
  const app = await setup(t, { clock: () => now, applicationMail: {
    async verify() {},
    async sendVerification(_password, message) {
      if (!available) throw new Error('SMTP unreachable')
      codes.push(message)
    },
  } })
  const owner = await admin(app)
  await configureGmail(owner)
  const send = (payload) => app.inject({ method: 'POST', url: '/onboarding/application', headers: { origin }, payload })
  assert.equal((await startVerification(app, applicationData.contact_email)).statusCode, 503)
  available = true
  const proof = await verifiedSubmission(app, codes, applicationData)
  const wrong = proof.verificationCode === '000000' ? '111111' : '000000'
  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.equal((await send({ ...proof, verificationCode: wrong })).statusCode, 400)
  }
  assert.equal((await send(proof)).statusCode, 400)
  const expiring = await verifiedSubmission(app, codes, applicationData)
  assert.equal((await startVerification(app, applicationData.contact_email)).statusCode, 429)
  now += 10 * 60_000 + 1
  assert.equal((await send(expiring)).statusCode, 400)
  assert.deepEqual((await owner('GET', '/manage/applications')).json().applications, [])
})

async function invite(owner) {
  const response = await owner('POST', '/manage/applications/invitations', { partner: 'Partner fixture' })
  assert.equal(response.statusCode, 201, response.body)
  const { link } = response.json()
  assert.equal(new URL(link).pathname, '/apply')
  assert.match(new URL(link).hash, /^#bn_inv_test_/)
  return new URL(link).hash.slice(1)
}

function useInvite(app, credential, payload) {
  return app.inject({
    method: payload === undefined ? 'GET' : 'POST',
    url: '/onboarding/application',
    headers: { origin, authorization: 'Invite ' + credential },
    payload,
  })
}

test('invited application is submitted once and approval issues exactly one API token', async (t) => {
  const codes = []
  const app = await setup(t, { applicationMail: { async verify() {}, async send() {}, async sendVerification(_pass, value) { codes.push(value) } } })
  const owner = await admin(app)
  await configureGmail(owner)
  assert.equal((await app.inject({ url: '/manage/applications' })).statusCode, 401)
  assert.equal((await useInvite(app, 'missing')).statusCode, 404)
  const credential = await invite(owner)
  assert.equal((await useInvite(app, credential)).json().status, 'invited')
  const invited = (await owner('GET', '/manage/applications')).json().applications[0]
  assert.equal((await owner('POST', `/manage/applications/${invited.id}/approve`, defaultToken)).statusCode, 409)
  assert.equal((await useInvite(app, credential, { ...applicationData, website: 'ftp://partner.example.test' })).statusCode, 400)
  const proof = await verifiedSubmission(app, codes, applicationData, credential)
  const submits = await Promise.all([useInvite(app, credential, proof), useInvite(app, credential, proof)])
  assert.deepEqual(submits.map(({ statusCode }) => statusCode).sort(), [201, 409])
  const management = await owner('GET', '/manage/applications')
  assert.ok(!management.body.includes(credential))
  const entry = management.json().applications[0]
  assert.equal(entry.status, 'pending')
  assert.deepEqual(entry.submission, applicationData)
  assert.equal((await useInvite(app, credential)).json().status, 'pending')
  assert.equal((await owner('GET', '/manage/dashboard')).json().tokens.length, 0)
  const path = `/manage/applications/${entry.id}/approve`
  const approvals = await Promise.all([owner('POST', path, defaultToken), owner('POST', path, defaultToken)])
  assert.deepEqual(approvals.map(({ statusCode }) => statusCode).sort(), [201, 409])
  const { plaintext, token } = approvals.find(({ statusCode }) => statusCode === 201).json()
  assert.equal((await fetchWith(app, plaintext, '/api/docs')).statusCode, 200)
  const publicStatus = await useInvite(app, credential)
  assert.equal(publicStatus.json().status, 'approved')
  assert.ok(!publicStatus.body.includes(plaintext) && !publicStatus.body.includes(applicationData.contact_email))
  const reviewed = (await owner('GET', '/manage/applications')).json().applications[0]
  assert.equal(reviewed.token_prefix, token.prefix)
  assert.equal((await owner('GET', '/manage/dashboard')).json().tokens.length, 1)
})

test('revoked, expired and rejected invitations cannot issue a token', async (t) => {
  let now = Date.UTC(2026, 11, 12, 4)
  const codes = []
  const app = await setup(t, { clock: () => now, applicationMail: { async verify() {}, async sendVerification(_pass, value) { codes.push(value) } } })
  let owner = await admin(app)
  await configureGmail(owner)
  const revoked = await invite(owner)
  const { id: revokedId } = (await owner('GET', '/manage/applications')).json().applications[0]
  assert.equal((await owner('POST', `/manage/applications/${revokedId}/revoke-invitation`)).statusCode, 200)
  assert.equal((await useInvite(app, revoked, applicationData)).statusCode, 404)
  now += 1
  const declined = await invite(owner)
  const proof = await verifiedSubmission(app, codes, {
    ...applicationData, commercial: true, commercial_details: 'Use in a store after the customer enters a public deck.',
  }, declined)
  assert.equal((await useInvite(app, declined, proof)).statusCode, 201)
  const { id: rejectedId } = (await owner('GET', '/manage/applications')).json().applications[0]
  assert.equal((await owner('POST', `/manage/applications/${rejectedId}/reject`)).statusCode, 200)
  assert.equal((await owner('POST', `/manage/applications/${rejectedId}/approve`, defaultToken)).statusCode, 409)
  assert.equal((await useInvite(app, declined)).json().status, 'rejected')
  const expired = await invite(owner)
  now += 7 * 86_400_000
  assert.equal((await useInvite(app, expired, applicationData)).statusCode, 404)
  owner = await admin(app)
  const results = (await owner('GET', '/manage/applications')).json().applications
  assert.deepEqual(results.map(({ status }) => status).sort(), ['expired', 'rejected', 'revoked'])
  assert.equal((await owner('GET', '/manage/dashboard')).json().tokens.length, 0)
})

test('existing active tokens use both latest deck routes regardless of their old grants', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'bottleneko-retired-'))
  t.after(() => rm(folder, { force: true, recursive: true }))
  const filename = join(folder, 'platform.sqlite')
  const previous = await buildApp({ mode: 'test', origin, passwordHash, tokenEncryptionKey, filename })
  let existing
  let restricted
  try {
    existing = await create(previous)
    restricted = await create(previous)
  } finally { await previous.close() }

  const oldDb = new Database(filename)
  try {
    const setOldScopes = oldDb.prepare('UPDATE tokens SET scopes = ? WHERE id = ?')
    setOldScopes.run(JSON.stringify(['ws.decks.read', 'ws.decks.summary', 'ws.cards.list', 'ws.decks.export']), existing.token.id)
    setOldScopes.run('[]', restricted.token.id)
  } finally { oldDb.close() }

  const app = await setup(t, { filename })
  for (const { plaintext } of [existing, restricted]) {
    const docs = await fetchWith(app, plaintext, '/api/docs')
    assert.deepEqual(docs.json().operations.map(({ path }) => path), currentPaths)
    const single = await fetchWith(app, plaintext, '/api/ws/decks/DEMO2026')
    assert.equal(single.statusCode, 200)
    assert.equal(single.json().code, 'DEMO2026')
    const batch = await app.inject({
      method: 'POST', url: '/api/ws/decks/batch',
      headers: { authorization: 'Bearer ' + plaintext }, payload: { codes: ['DEMO2026'] },
    })
    assert.equal(batch.statusCode, 200)
    assert.deepEqual(batch.json()[0].deck, single.json())
    assert.deepEqual((await fetchWith(app, plaintext, '/api/token/usage')).json().token.scopes, currentScopes)
  }

  const retired = [
    '/v1/ws/decks/DEMO2026', '/v1/ws/decks/DEMO2026/summary', '/v1/ws/decks/DEMO2026/detail',
    '/v1/ws/cards', '/v1/ws/cards/info?ids=TEST', '/v1/ws/cards/test',
    '/v1/ws/series', '/v1/ws/series/1', '/v1/ws/series/1/cards', '/v1/ws/products',
    '/api/ws/decks/DEMO2026/export',
  ]
  for (const path of retired) {
    assert.equal((await fetchWith(app, existing.plaintext, path)).statusCode, 404, path)
  }
  assert.equal((await fetchWith(app, existing.plaintext, '/api/ws/decks/name%2Fother')).statusCode, 400)
})

test('only the owner session can reveal a token from the same origin, with no caching and an audit entry', async (t) => {
  const app = await setup(t)
  const { owner, token, plaintext } = await create(app)
  const path = `/manage/tokens/${token.id}/reveal`
  assert.equal(token.can_reveal, true)
  const blocked = await app.inject({ method: 'POST', url: path, headers: { origin, authorization: 'Bearer ' + plaintext } })
  assert.equal(blocked.statusCode, 401)
  assert.ok(!blocked.body.includes(plaintext))
  assert.equal((await owner('GET', path)).statusCode, 404)
  const session = await app.inject({ method: 'POST', url: '/manage/session', headers: { origin }, payload: { password } })
  const cookie = session.headers['set-cookie'].split(';')[0]
  const invalid = await app.inject({ method: 'POST', url: path, headers: { cookie, origin: 'https://other.test' } })
  assert.equal(invalid.statusCode, 403)
  assert.ok(!invalid.body.includes(plaintext))
  const historyPath = `/manage/tokens/${token.id}/history`
  assert.deepEqual((await owner('GET', historyPath)).json().events.map(({ event }) => event), ['created'])
  const revealed = await owner('POST', path)
  assert.equal(revealed.statusCode, 200)
  assert.equal(revealed.headers['cache-control'], 'no-store')
  assert.deepEqual(revealed.json(), { plaintext })
  assert.deepEqual((await owner('GET', historyPath)).json().events.map(({ event }) => event), ['token_revealed', 'created'])
  assert.equal((await fetchWith(app, plaintext, '/api/ws/decks/DEMO2026')).statusCode, 200)
  assert.ok(!(await owner('GET', '/manage/dashboard')).body.includes(plaintext))
  assert.equal((await owner('POST', path.replace(token.id, 'not-an-id'))).statusCode, 404)
  await owner('DELETE', '/manage/session')
  assert.equal((await owner('POST', path)).statusCode, 401)
})

test('the same vault key restores encrypted tokens across restarts and legacy rows remain valid', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'bottleneko-vault-'))
  t.after(() => rm(folder, { force: true, recursive: true }))
  const config = { origin, passwordHash, tokenEncryptionKey, mode: 'test', filename: join(folder, 'platform.sqlite') }
  const original = await buildApp(config)
  let preserved
  let legacy
  try {
    preserved = await create(original)
    legacy = await create(original)
  } finally { await original.close() }

  const db = new Database(config.filename)
  try {
    const stored = db.prepare('SELECT envelope FROM token_secrets WHERE token_id = ?').get(preserved.token.id)
    assert.match(stored.envelope, /^v1\./)
    assert.ok(!stored.envelope.includes(preserved.plaintext))
    assert.ok(!JSON.stringify(db.prepare('SELECT * FROM tokens WHERE id = ?').get(preserved.token.id)).includes(preserved.plaintext))
    db.prepare('DELETE FROM token_secrets WHERE token_id = ?').run(legacy.token.id)
  } finally { db.close() }

  await assert.rejects(buildApp({ ...config, tokenEncryptionKey: secret() }), /does not match the token vault/)
  const restarted = await setup(t, config)
  const owner = await admin(restarted)
  const dashboard = (await owner('GET', '/manage/dashboard')).json()
  assert.equal(dashboard.tokens.find(({ id }) => id === legacy.token.id).can_reveal, false)
  assert.equal(dashboard.tokens.find(({ id }) => id === preserved.token.id).can_reveal, true)
  assert.equal((await owner('POST', `/manage/tokens/${preserved.token.id}/reveal`)).json().plaintext, preserved.plaintext)
  const cannotReveal = await owner('POST', `/manage/tokens/${legacy.token.id}/reveal`)
  assert.equal(cannotReveal.statusCode, 404)
  assert.equal(cannotReveal.json().error.code, 'TOKEN_SECRET_UNAVAILABLE')
  assert.equal((await fetchWith(restarted, legacy.plaintext, '/api/docs')).statusCode, 200)
  const replacement = (await owner('POST', `/manage/tokens/${legacy.token.id}/rotate`)).json()
  assert.equal((await fetchWith(restarted, legacy.plaintext, '/api/docs')).statusCode, 401)
  assert.equal((await owner('POST', `/manage/tokens/${replacement.token.id}/reveal`)).json().plaintext, replacement.plaintext)
})

test('token usage reports its own counters and reset times even after its deck quota is exhausted', async (t) => {
  let now = Date.UTC(2026, 11, 12, 23, 59, 59)
  const app = await setup(t, { clock: () => now })
  const first = await create(app, { minute_limit: 1, day_limit: 2 })
  const second = await create(app, { label: '別的應用', minute_limit: 7, day_limit: 12 })
  const path = '/api/token/usage'
  assert.equal((await app.inject({ url: path })).statusCode, 401)
  const before = await fetchWith(app, first.plaintext, path)
  assert.equal(before.headers['cache-control'], 'no-store')
  assert.deepEqual(before.json(), {
    token: { label: first.token.label, prefix: first.token.prefix, status: 'active', scopes: currentScopes, expiresAt: null },
    limits: {
      perMinute: { limit: 1, used: 0, remaining: 1, resetsAt: '2026-12-13T00:00:00.000Z' },
      perDay: { limit: 2, used: 0, remaining: 2, resetsAt: '2026-12-13T00:00:00.000Z' },
    },
    checkedAt: '2026-12-12T23:59:59.000Z',
  })
  const deckPath = '/api/ws/decks/DEMO2026'
  assert.equal((await fetchWith(app, first.plaintext, deckPath)).statusCode, 200)
  assert.equal((await fetchWith(app, first.plaintext, deckPath)).statusCode, 429)
  const after = (await fetchWith(app, first.plaintext, `${path}?id=${second.token.id}`)).json()
  assert.equal(after.token.label, first.token.label)
  assert.deepEqual([after.limits.perMinute.used, after.limits.perMinute.remaining, after.limits.perDay.used], [1, 0, 1])
  assert.equal((await fetchWith(app, second.plaintext, path)).json().limits.perDay.used, 0)
  now += 1000
  const renewed = (await fetchWith(app, first.plaintext, path)).json()
  assert.deepEqual([renewed.limits.perMinute.used, renewed.limits.perDay.used], [0, 0])
  assert.equal(renewed.limits.perDay.resetsAt, '2026-12-14T00:00:00.000Z')
  await first.owner('POST', `/manage/tokens/${first.token.id}/pause`)
  assert.equal((await fetchWith(app, first.plaintext, path)).statusCode, 401)
})

test('machine-readable discovery stays public while current API details require a token', async (t) => {
  const app = await setup(t)
  const index = await app.inject({ url: '/llms.txt' })
  assert.equal(index.statusCode, 200)
  assert.match(index.headers['content-type'], /text\/plain/)
  assert.ok(index.body.includes('/api/docs/guide.md') && index.body.includes('/mcp'))
  assert.ok(index.body.includes('/changelog.md'))
  assert.match(index.headers.link, /rel="api-catalog"/)
  const publicGuide = await app.inject({ url: '/docs/ai' })
  assert.equal(publicGuide.statusCode, 200)
  assert.match(publicGuide.headers['content-type'], /text\/html/)
  assert.match(publicGuide.body, /<a href="\/llms.txt">/)
  assert.match(publicGuide.body, /get_developer_guide/)
  const catalog = await app.inject({ url: '/.well-known/api-catalog' })
  assert.equal(catalog.statusCode, 200)
  assert.match(catalog.headers['content-type'], /application\/linkset\+json/)
  assert.deepEqual(catalog.json().linkset[0]['service-doc'], [{ href: origin + '/docs/ai', type: 'text/html' }])
  const changelog = await app.inject({ url: '/changelog.md' })
  for (const response of [index, publicGuide, catalog, changelog]) {
    assert.doesNotMatch(response.body, /\/v\d+\//)
    assert.doesNotMatch(response.headers.link ?? '', /\/v\d+\//)
  }
  assert.equal(changelog.statusCode, 200)
  assert.match(changelog.headers['content-type'], /text\/markdown/)
  assert.deepEqual([...changelog.body.matchAll(/^## v([\d.]+) · (.+)$/gm)].map((match) => [match[1], match[2]]),
    apiReleases.map(({ version, date }) => [version, date]))
  const head = await app.inject({ method: 'HEAD', url: '/.well-known/api-catalog' })
  assert.equal(head.statusCode, 200)
  assert.match(head.headers.link, /rel="api-catalog"/)
  assert.equal((await app.inject({ url: '/api/docs/guide.md' })).statusCode, 401)
  const { plaintext } = await create(app)
  const guide = await fetchWith(app, plaintext, '/api/docs/guide.md')
  assert.equal(guide.statusCode, 200)
  assert.match(guide.headers['content-type'], /text\/markdown/)
  assert.equal(guide.headers['cache-control'], 'no-store')
  assert.deepEqual([...guide.body.matchAll(/^## (.+)$/gm)].map((match) => match[1]),
    ['牌組查詢', 'SPEC 文件', 'Token 驗證', '瀏覽器 SDK 與我的牌組', '使用貓罐子登入（後端身分辨識）', '用量與限制', 'AI 與 MCP'])
  assert.match(guide.body, /`soul`（魂傷）/)
  assert.ok(['get_token_usage', 'query_ws_deck', 'query_ws_decks'].every((name) => guide.body.includes(name)))
  assert.ok(!guide.body.includes('get_ws_deck_detail') && !guide.body.includes(plaintext))
})

test('remote MCP serves both protocol generations and shares REST authorization, quota, and logs', async (t) => {
  const now = Date.UTC(2026, 11, 12, 8)
  const app = await setup(t, { clock: () => now })
  const { owner, token, plaintext } = await create(app, { minute_limit: 2, day_limit: 5 })
  const headers = {
    host: new URL(origin).host, authorization: 'Bearer ' + plaintext,
    accept: 'application/json, text/event-stream', 'content-type': 'application/json',
  }
  let id = 0
  const call = async (method, params, extraHeaders = {}) => {
    const response = await app.inject({
      method: 'POST', url: '/mcp', headers: { ...headers, ...extraHeaders },
      payload: { jsonrpc: '2.0', id: ++id, method, params },
    })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.headers['cache-control'], 'no-store')
    const eventData = response.body.split('\n').find((line) => line.startsWith('data: '))
    return JSON.parse(eventData ? eventData.slice(6) : response.body)
  }

  for (const [extra, code] of [[{ authorization: '' }, 401], [{ origin: 'https://foreign.test' }, 403], [{ host: 'foreign.test' }, 403]]) {
    const response = await app.inject({
      method: 'POST', url: '/mcp', headers: { ...headers, ...extra },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    })
    assert.equal(response.statusCode, code)
  }
  assert.equal((await app.inject({ url: '/mcp', headers })).statusCode, 405)
  const initialized = await call('initialize', { protocolVersion: '2025-11-25', clientInfo: { name: 'test', version: '1' }, capabilities: {} })
  assert.equal(initialized.result.serverInfo.name, 'bottleneko-developers')
  assert.match(initialized.result.instructions, /get_developer_guide/)
  const listed = await call('tools/list', {}, { 'mcp-protocol-version': '2025-11-25' })
  assert.deepEqual(listed.result.tools.map(({ name }) => name), ['query_ws_deck', 'query_ws_decks', 'get_token_usage', 'get_developer_guide'])
  const resource = await call('resources/read', { uri: origin + '/api/docs/guide.md' })
  const resources = await call('resources/list', {})
  assert.deepEqual(resources.result.resources.map(r => r.uri), [origin + '/api/docs/guide.md'])
  const savedUri = origin + '/v1/docs/guide.md'
  const saved = await call('resources/read', { uri: savedUri })
  assert.deepEqual(saved.result.contents, [{ ...resource.result.contents[0], uri: savedUri }])
  assert.match(resource.result.contents[0].text, /query_ws_decks/)
  assert.ok(!resource.result.contents[0].text.includes('get_ws_deck_summary'))
  const guideTool = await call('tools/call', { name: 'get_developer_guide', arguments: {} })
  assert.equal(guideTool.result.structuredContent.text, resource.result.contents[0].text)
  assert.equal(guideTool.result.structuredContent.sourceUrl, origin + '/api/docs/guide.md')
  const apiTool = await call('tools/call', { name: 'get_developer_guide', arguments: { format: 'openapi' } })
  assert.equal(apiTool.result.structuredContent.mimeType, 'application/json')
  assert.equal(apiTool.result.structuredContent.sourceUrl, origin + '/api/docs/openapi.json')
  assert.deepEqual(Object.keys(apiTool.result.structuredContent.specification.paths), specPaths)
  for (const response of [initialized, listed, resources, resource, guideTool, apiTool]) {
    assert.doesNotMatch(JSON.stringify(response.result), /\/v\d+\//)
  }
  const details = await call('tools/call', { name: 'get_ws_deck_detail', arguments: { code: 'DEMO2026' } })
  assert.ok(details.error || details.result.isError)
  const tool = await call('tools/call', { name: 'query_ws_deck', arguments: { code: 'DEMO2026', format: 'card' } })
  assert.equal(tool.result.structuredContent.cards[0].quantity, 2)
  const batchTool = await call('tools/call', { name: 'query_ws_decks', arguments: { codes: ['DEMO2026'], format: 'card' } })
  assert.deepEqual(batchTool.result.structuredContent.results[0].deck, tool.result.structuredContent)

  const modern = await call('tools/call', {
    name: 'get_token_usage', arguments: {},
    _meta: {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
      'io.modelcontextprotocol/clientCapabilities': {},
    },
  }, {
    'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': 'get_token_usage',
  })
  assert.equal(modern.result.structuredContent.limits.perMinute.used, 2)
  assert.equal(modern.result.structuredContent.limits.perMinute.remaining, 0)
  const limited = await call('tools/call', { name: 'query_ws_deck', arguments: { code: 'DEMO2026' } })
  assert.equal(limited.result.isError, true)
  assert.equal(limited.result.structuredContent.status, 429)
  assert.equal(limited.result.structuredContent.retryAfter, 60)
  assert.equal((await fetchWith(app, plaintext, '/api/ws/decks/DEMO2026')).statusCode, 429)

  const usage = (await owner('GET', `/manage/usage?id=${token.id}`)).json().logs
  assert.equal(usage.filter(({ charged }) => charged).length, 2)
  assert.ok(usage.some(({ route, charged }) => route === '/mcp' && charged === 0))
  assert.ok(usage.some(({ route, status }) => route === '/api/ws/decks/{code}' && status === 429))
})

test('popup SDK grants bind site, consent, PKCE, user, scope, quota, cursor and revocation', async (t) => {
  const mainSite = 'https://example.test'
  const issuer = 'https://auth.example.test'
  const website = 'https://shop.example.org'
  const other = 'https://other.example.org'
  const host = new URL(issuer).host
  const apiHost = new URL(origin).host
  const path = '/api/ws/me/decks'
  const { privateKey } = await generateKeyPair('RS256', { extractable: true })
  const signingJwk = { ...await exportJWK(privateKey), kid: 'test-oidc-key' }
  let now = Date.UTC(2026, 11, 17, 2)
  const started = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const rows = ['PUBLIC', 'PRIVATE', 'LEGACY'].map((code, index) => ({
    code, id: 3 - index, title: null, visibility: index ? 'private' : 'public', updatedAt: new Date(now), description: 'hidden',
  }))
  const app = await setup(t, {
    clock: () => now, oidc: { origin: issuer, signingJwk }, accountConsentOrigin: mainSite,
    verifyAccount: async proof => ({ status: 'ok', uid: proof.split('.')[2], expiresAt: now + 1800000 }),
    accountReader: {
      async list(uid, before, count) {
        if (uid === 'pending') {
          started.resolve()
          await resume.promise
          return rows
        }
        if (uid === 'unavailable') throw new Error('sensitive source error')
        if (uid !== 'alpha') return []
        return rows.filter(row => !before || row.id < before).slice(0, count)
      },
      async close() {},
    },
  })
  const owner = await admin(app)
  const settings = { ...defaultToken, minute_limit: 3, oauth_redirect_uri: website, oauth_popup_origin: website }
  const make = oauth_popup_origin => owner('POST', '/manage/tokens', { ...settings, oauth_popup_origin })
  for (const invalid of ['http://shop.example.org', website + '/', website + '/path', website + '?x', 'https://*.example.org', 'https://user@shop.example.org']) {
    assert.equal((await make(invalid)).statusCode, 400)
  }
  const { token, plaintext } = (await make(website)).json()
  const second = (await make(other)).json().token
  const clientId = token.oauth_popup_client_id
  assert.notEqual(clientId, token.oauth_client_id)
  const docs = (await fetchWith(app, plaintext, '/api/docs')).json()
  assert.equal(docs.oauthPopupClientId, clientId)
  assert.equal(docs.oauthPopupOrigin, website)
  assert.equal(docs.popupEnabled, true)
  const sdk = await app.inject({ url: '/sdk.js', headers: { host: apiHost } })
  assert.match(sdk.headers['content-type'], /javascript/)
  assert.ok(sdk.body.includes(origin + '/api/ws/me/decks'))
  assert.doesNotMatch(sdk.body, /\/v\d+\//)
  assert.ok(!sdk.body.includes(plaintext))
  const request = (method, url, payload, headers = {}) => app.inject({ method, url, payload, headers: { host, ...headers } })
  const discovery = (await request('GET', '/.well-known/openid-configuration')).json()
  assert.deepEqual(discovery.scopes_supported, ['openid', 'decks.read'])
  const verifier = secret()
  const query = {
    client_id: clientId, redirect_uri: website, response_type: 'code', response_mode: 'web_message', scope: 'decks.read',
    state: secret(), nonce: secret(), code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  }
  const start = overrides => request('GET', '/oauth/authorize?' + new URLSearchParams({ ...query, ...overrides }))
  for (const overrides of [{ client_id: token.oauth_client_id }, { redirect_uri: other }, { response_mode: 'query' },
    { scope: 'openid' }, { code_challenge_method: 'plain' }, { client_id: second.oauth_popup_client_id }]) {
    assert.equal((await start(overrides)).statusCode, 400)
  }
  async function consent(uid = 'alpha', openid = false) {
    const begin = await start(openid ? { scope: 'openid', client_id: token.oauth_client_id, response_mode: 'query' } : {})
    assert.equal(begin.statusCode, 302, begin.body)
    const url = '/oauth/requests/' + new URL(begin.headers.location).searchParams.get('request')
    const headers = { origin: mainSite, cookie: begin.headers['set-cookie'].split(';')[0] }
    const info = (await request('GET', url, undefined, headers)).json()
    const result = (await request('POST', url, uid ? { approve: true, idToken: 'signed.in.' + uid } : { approve: false }, headers)).json()
    if (openid) return new URL(result.redirect).searchParams.get('code')
    assert.equal(info.scope, 'decks.read')
    assert.equal(info.responseMode, 'web_message')
    assert.equal(info.callbackOrigin, website)
    assert.deepEqual(Object.keys(result), ['origin', 'message'])
    assert.equal(result.origin, website)
    assert.equal(result.message.state, query.state)
    assert.equal(result.message.type, 'bottleneko:oauth')
    if (!uid) assert.equal(result.message.error, 'access_denied')
    return result.message.code
  }
  const exchange = (code, overrides = {}, headers = { origin: website }) => request('POST', '/oauth/token', new URLSearchParams({
    grant_type: 'authorization_code', code, code_verifier: verifier, client_id: clientId, redirect_uri: website, ...overrides,
  }).toString(), { 'content-type': 'application/x-www-form-urlencoded', ...headers })
  const lookup = (access, suffix = '', source) => app.inject({
    url: path + suffix, headers: { host: apiHost, authorization: 'Bearer ' + access, ...(source && { origin: source }) },
  })
  const basic = { authorization: 'Basic ' + Buffer.from(token.oauth_client_id + ':' + plaintext).toString('base64') }
  const backend = await consent('alpha', true)
  assert.equal((await exchange(backend)).statusCode, 400)
  const login = (await exchange(backend, { client_id: token.oauth_client_id }, basic)).json()
  assert.equal(login.scope, 'openid')
  assert.equal((await lookup(login.access_token)).statusCode, 401)
  assert.equal((await lookup(plaintext)).statusCode, 401)
  await consent(null)
  const code = await consent()
  assert.equal((await exchange(code, {}, {})).statusCode, 401)
  assert.equal((await exchange(code, {}, { origin: other })).statusCode, 401)
  assert.equal((await exchange(code, { code_verifier: secret() })).json().error, 'invalid_grant')
  assert.equal((await exchange(code, { client_id: token.oauth_client_id }, basic)).json().error, 'invalid_grant')
  const issued = await exchange(code)
  assert.equal(issued.headers['access-control-allow-origin'], website)
  assert.equal(issued.headers['access-control-allow-credentials'], undefined)
  assert.equal((await exchange(code)).statusCode, 400)
  const { access_token: access, ...metadata } = issued.json()
  assert.deepEqual(metadata, { token_type: 'Bearer', scope: 'decks.read', expires_in: 900 })
  assert.equal((await fetchWith(app, access, '/api/docs')).statusCode, 401)
  assert.equal((await fetchWith(app, access, '/api/ws/decks/PRIVATE2026')).statusCode, 401)
  const preflight = source => app.inject({ method: 'OPTIONS', url: path, headers: { host: apiHost, origin: source } })
  assert.equal((await preflight(website)).statusCode, 204)
  const oldList = '/v2/ws/me/decks'
  const oldPreflight = await app.inject({ method: 'OPTIONS', url: oldList, headers: { host: apiHost, origin: website } })
  assert.equal(oldPreflight.statusCode, 204)
  assert.equal(oldPreflight.headers['access-control-allow-origin'], website)
  const untrusted = await preflight(website + '.evil.test')
  assert.equal(untrusted.statusCode, 403)
  assert.equal(untrusted.headers['access-control-allow-origin'], undefined)
  assert.equal((await lookup(access, '', other)).statusCode, 401)
  for (const value of ['?uid=beta', '?limit=101', '?limit=0', '?cursor=garbage', '?limit=1&limit=2']) {
    assert.equal((await lookup(access, value)).statusCode, 400)
  }
  const first = await lookup(access, '?limit=2', website)
  assert.equal(first.headers['cache-control'], 'no-store')
  assert.equal(first.headers['access-control-allow-origin'], website)
  assert.deepEqual(first.json().decks.map(d => d.code), ['PUBLIC', 'PRIVATE'])
  assert.deepEqual(Object.keys(first.json().decks[1]), ['code', 'title', 'visibility', 'updatedAt'])
  const next = '?cursor=' + first.json().nextCursor
  const beta = (await exchange(await consent('beta'))).json().access_token
  assert.equal((await lookup(beta, next)).statusCode, 400)
  assert.deepEqual((await lookup(beta)).json(), { decks: [], nextCursor: null })
  const last = (await app.inject({ url: oldList + next, headers: {
    host: apiHost, origin: website, authorization: 'Bearer ' + access,
  } })).json()
  assert.equal(last.decks[0].code, 'LEGACY')
  assert.equal(last.nextCursor, null)
  assert.equal((await lookup(access)).statusCode, 429)
  assert.equal((await fetchWith(app, plaintext, '/api/ws/decks/DEMO2026')).statusCode, 429)
  const logs = (await owner('GET', '/manage/usage')).json().logs.filter(log => log.route === path)
  assert.equal(logs.reduce((total, log) => total + log.charged, 0), 3)
  assert.doesNotMatch(JSON.stringify(logs), /"alpha"|"beta"|"PRIVATE"|bn_user_|cursor=/)
  assert.ok(!JSON.stringify(logs).includes(first.json().nextCursor))
  const revoke = await request('POST', '/oauth/account/grants', { idToken: 'signed.in.alpha', revokeClientId: clientId }, { origin: mainSite })
  assert.deepEqual(revoke.json().grants.map(row => row.scope), ['openid'])
  assert.equal((await lookup(access)).statusCode, 401)
  now += 60000
  assert.equal((await lookup(beta)).statusCode, 200)
  const outage = (await exchange(await consent('unavailable'))).json().access_token
  const failed = await lookup(outage)
  assert.equal(failed.statusCode, 503)
  assert.doesNotMatch(failed.body, /sensitive/)
  now += 14 * 60000
  assert.equal((await lookup(beta)).statusCode, 401)
  const pending = (await exchange(await consent('pending'))).json().access_token
  const inFlight = lookup(pending).then(response => response)
  await started.promise
  await request('POST', '/oauth/account/grants', { idToken: 'signed.in.pending', revokeClientId: clientId }, { origin: mainSite })
  resume.resolve()
  const cancelled = await inFlight
  assert.equal(cancelled.statusCode, 401)
  assert.doesNotMatch(cancelled.body, /PRIVATE/)
  const manage = '/manage/tokens/' + token.id
  const paused = (await exchange(await consent())).json().access_token
  await owner('POST', manage + '/pause')
  await owner('POST', manage + '/resume')
  assert.equal((await lookup(paused)).statusCode, 401)
  const rotated = (await exchange(await consent())).json().access_token
  const replacement = (await owner('POST', manage + '/rotate')).json().token
  assert.equal(replacement.oauth_popup_client_id, clientId)
  assert.equal((await lookup(rotated)).statusCode, 401)
  const changed = (await exchange(await consent())).json().access_token
  const updated = await owner('PUT', '/manage/tokens/' + replacement.id, { ...settings, oauth_popup_origin: other })
  assert.equal(updated.statusCode, 200)
  assert.notEqual(updated.json().token.oauth_popup_client_id, clientId)
  assert.equal((await lookup(changed)).statusCode, 401)
  assert.equal((await start({})).statusCode, 400)
})

test('developer management is application-scoped and allows only the first SDK site registration', async t => {
  const { privateKey } = await generateKeyPair('RS256', { extractable: true })
  const signingJwk = { ...await exportJWK(privateKey), kid: 'sdk-site' }
  const app = await setup(t, {
    oidc: { origin: 'https://auth.example.test', signingJwk }, accountConsentOrigin: 'https://example.test',
    verifyAccount: async () => ({ status: 'invalid' }),
    accountReader: { async list() { throw new Error('no deck access during registration') }, async close() {} },
  })
  const { owner, token, plaintext } = await create(app)
  const other = (await owner('POST', '/manage/tokens', { ...defaultToken, label: 'Other app' })).json()
  const site = 'https://shop.example.org:8443'
  const secondSite = 'https://another.example.org'
  const profile = value => fetchWith(app, value, '/api/developer')
  const enroll = (value, website, extra = {}, source = origin) => app.inject({
    method: 'POST', url: '/api/developer/sdk', payload: { origin: website, ...extra },
    headers: { origin: source, authorization: 'Bearer ' + value },
  })
  assert.equal((await app.inject({ url: '/api/developer' })).statusCode, 401)
  assert.equal((await enroll('bn_user_test_' + secret(), site)).statusCode, 401)
  assert.equal((await enroll(plaintext, site, {}, secondSite)).statusCode, 403)
  const initial = await profile(plaintext)
  assert.equal(initial.headers['cache-control'], 'no-store')
  assert.equal(initial.json().popupRegistration, 'available')
  assert.equal(initial.json().oauthPopupClientId, undefined)
  assert.ok(!initial.body.includes(plaintext) && !initial.body.includes('Other app'))
  assert.equal((await fetchWith(app, plaintext, '/api/docs')).json().oauthPopupClientId, undefined)
  for (const invalid of ['http://shop.example.org', site + '/path', site + '?x=1', site + '#a', 'https://*.example.org', 'https://user@shop.example.org']) {
    assert.equal((await enroll(other.plaintext, invalid)).statusCode, 400)
  }
  assert.equal((await enroll(other.plaintext, site, { tokenId: token.id })).statusCode, 400)
  const results = await Promise.all([site, secondSite].map(website => enroll(plaintext, website)))
  assert.deepEqual(results.map(r => r.statusCode).sort(), [200, 409])
  const registered = results.find(r => r.statusCode === 200).json()
  const { oauthPopupOrigin: savedSite, oauthPopupClientId: clientId } = registered
  assert.match(clientId, /^[a-f0-9-]{36}$/)
  assert.equal(registered.popupRegistration, 'active')
  const retry = await app.inject({ method: 'POST', url: '/v1/developer/sdk', payload: { origin: savedSite },
    headers: { origin, authorization: 'Bearer ' + plaintext } })
  assert.deepEqual(retry.json(), registered)
  assert.deepEqual((await enroll(plaintext, savedSite)).json(), registered)
  assert.equal((await profile(other.plaintext)).json().popupRegistration, 'available')
  const saved = (await profile(plaintext)).json()
  assert.equal(saved.oauthPopupClientId, clientId)
  assert.equal(saved.usage.limits.perDay.used, 0)
  assert.equal((await fetchWith(app, plaintext, '/api/docs')).json().oauthPopupClientId, clientId)
  const path = '/manage/tokens/' + token.id
  const audit = (await owner('GET', path + '/history')).json().events
  assert.equal(audit.filter(event => event.event === 'sdk_registered').length, 1)
  await owner('POST', path + '/pause')
  assert.equal((await enroll(plaintext, savedSite)).statusCode, 401)
  assert.equal((await profile(plaintext)).statusCode, 401)
  await owner('POST', path + '/resume')
  await owner('PUT', path, { ...defaultToken, oauth_popup_origin: null })
  assert.equal((await profile(plaintext)).json().popupRegistration, 'locked')
  assert.equal((await enroll(plaintext, site)).statusCode, 403)
  const replacement = (await owner('POST', path + '/rotate')).json()
  assert.equal((await profile(plaintext)).statusCode, 401)
  assert.equal((await enroll(replacement.plaintext, site)).statusCode, 403)
  await owner('PUT', '/manage/tokens/' + replacement.token.id, { ...defaultToken, oauth_popup_origin: site })
  const restored = (await profile(replacement.plaintext)).json()
  assert.equal(restored.popupRegistration, 'active')
  assert.notEqual(restored.oauthPopupClientId, clientId)
  for (let n = 0; n < 3; n++) assert.equal((await enroll(other.plaintext, secondSite)).statusCode, 200)
  assert.equal((await enroll(other.plaintext, secondSite)).statusCode, 429)
})

test('disabled SDK environments still allow viewing the developer profile', async t => {
  const app = await setup(t)
  const { plaintext } = await create(app)
  const headers = { origin, authorization: 'Bearer ' + plaintext }
  const profile = await app.inject({ url: '/api/developer', headers })
  assert.equal(profile.json().popupRegistration, 'disabled')
  const result = await app.inject({ method: 'POST', url: '/api/developer/sdk', headers, payload: { origin: 'https://shop.example.org' } })
  assert.equal(result.statusCode, 404)
  assert.equal((await fetchWith(app, plaintext, '/api/docs')).json().oauthPopupClientId, undefined)
})
