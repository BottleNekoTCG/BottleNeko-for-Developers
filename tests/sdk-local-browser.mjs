// Run against npm run sdk:local. Only static files come from localhost.
// Auth, WS and token endpoints run entirely inside the test with a separate in-memory store.
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import Fastify from 'fastify'
import { chromium, expect } from '@playwright/test'
import { createOidcIssuer, registerAccountRoutes } from '../server/account-routes.mjs'
import { registerAccountDecks } from '../server/account-decks.mjs'
import { openStore } from '../server/store.mjs'
import { secret } from '../server/security.mjs'
import { client, issuer, mainSite } from '../tools/sdk-local/site.mjs'
import { summaries } from '../tools/sdk-local/run.mjs'

const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL ?? 'chrome' })
const tokenEncryptionKey = secret()
const store = openStore(':memory:', { mode: 'test', tokenEncryptionKey, retentionDays: 1 })
const app = Fastify({ genReqId: () => randomUUID() })
try {
  // Match the public client ID embedded in the static example, while issuing
  // credentials only from this test's isolated store.
  const config = await (await fetch(client + '/config.js')).text()
  const publicId = config.match(/"([a-f0-9-]{36})"/)[1]
  const { token } = store.create({ label: 'BottleNeko SDK 本機測試', partner: '貓罐子', contact: '', purpose: '本機',
    minute_limit: 5, day_limit: 50, expires_at: null, oauth_popup_origin: client, oauth_popup_client_id: publicId })
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const common = {
    issuer: await createOidcIssuer({ origin: issuer, subjectKey: tokenEncryptionKey, clock: Date.now,
      signingJwk: { ...privateKey.export({ format: 'jwk' }), kid: 'fixture' } }),
    error: (reply, status, code) => reply.code(status).send({ error: { code } }),
    validate: (schema, data) => schema.parse(data), mode: 'test', consentOrigin: mainSite, localClient: client,
  }
  const uid = 'sdk-local-user'
  const now = Math.floor(Date.now() / 1000)
  const part = data => Buffer.from(JSON.stringify(data)).toString('base64url')
  const idToken = [part({ alg: 'RS256' }), part({ user_id: uid, sub: uid, auth_time: now, iat: now, exp: now + 3600,
    firebase: { sign_in_provider: 'password' } }), 'test-signature'].join('.')
  const user = { name: '測試帳號', email: 'sdk@example.test', publicId: uid, role: 'user', head: '/images/cover.png',
    cover: null, about: null, updatedAt: new Date().toISOString(), heroExpired: null }
  const preference = {
    systemLanguage: 'zh-TW', deckFormat: '', deckDefaultName: '', translationLang: 'zh', translationLanguage: 'zh',
    translation: true, showType: 'image', showPrice: true, showStack: true, coverEffect: true,
    filterFavorite: [], filterKeyword: [], deckDefaultGroup: '', theaterMode: false, vibrate: false, coverFollow: false,
  }
  let decks
  registerAccountRoutes(app, { ...common, accounts: store.accounts, popupEnabled: true, limitPublic: () => false,
    verifyAccount: async (proof, { approving }) => {
      assert.equal(proof, idToken)
      if (approving) {
        decks = summaries(Array.from({ length: 106 }, (_, i) => ({
          code: 'D' + i, title: '牌組 ' + i, updatedAt: user.updatedAt, isPublic: i < 70, isOnline: i !== 4,
        })))
      }
      return { status: 'ok', uid, expiresAt: Date.now() + 3600000 }
    },
  })
  registerAccountDecks(app, { ...common, store, origin: client, tokenEncryptionKey,
    reader: { async list(owner, before, count) {
      assert.equal(owner, uid)
      return decks.filter(d => !before || d.id < before).slice(0, count)
    } },
  })
  const context = await browser.newContext({ locale: 'zh-TW', viewport: { width: 375, height: 770 } })
  context.setDefaultTimeout(10000)
  await context.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin === issuer || (url.origin === client && url.pathname.startsWith('/api/'))) {
      const headers = { ...await req.allHeaders(), host: url.host }
      const response = await app.inject({ method: req.method(), url: url.pathname + url.search, headers, payload: req.postData() ?? undefined })
      const out = Object.fromEntries(Object.entries(response.headers).map(([k, v]) => [k, String(v)]))
      return route.fulfill({ status: response.statusCode, headers: out, body: response.rawPayload })
    }
    if (url.origin === client && url.pathname === '/config.js') {
      return route.fulfill({ contentType: 'text/javascript', body: 'window.sdkClientId=' + JSON.stringify(token.oauth_popup_client_id) })
    }
    if (url.hostname === 'identitytoolkit.googleapis.com') {
      const record = { localId: uid, email: user.email, displayName: user.name, emailVerified: true }
      return route.fulfill({ json: url.pathname.endsWith(':signInWithPassword')
        ? { ...record, idToken, expiresIn: '3600', refreshToken: 'test', registered: true }
        : { users: [{ ...record, providerUserInfo: [{ providerId: 'password' }] }] } })
    }
    if (url.origin === mainSite && url.pathname === '/auth/me') {
      assert.equal(req.headers().authorization, 'Bearer ' + idToken)
      return route.fulfill({ json: { user, preference } })
    }
    if ([client, mainSite].includes(url.origin) && req.method() === 'GET' && !req.headers().authorization) return route.continue()
    return route.abort()
  })
  const page = await context.newPage()
  await page.goto(client)
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#login').click()])
  await popup.locator('#login-email').fill(user.email)
  await popup.locator('#login-password').fill('fixture-password')
  await popup.getByRole('button', { name: '登入', exact: true }).click()
  const accept = popup.getByRole('button', { name: '同意並繼續' })
  await expect(accept).toBeVisible()
  const cancel = popup.getByRole('button', { name: '取消', exact: true })
  await expect(cancel).toBeVisible()
  const details = popup.locator('dl dd bdi')
  await expect(details).toHaveText(['BottleNeko SDK 本機測試', client, '貓罐子', user.name])
  await expect(popup.getByText(/私人牌組/).first()).toBeVisible()
  for (const [width, height, colorScheme] of [[490, 740, 'light'], [375, 812, 'light'], [320, 568, 'light'], [390, 844, 'dark']]) {
    await popup.setViewportSize({ width, height })
    await popup.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await popup.evaluate(async () => {
      await document.fonts.ready
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
    const dimensions = await popup.locator('#main').evaluate(element => ({
      width: element.clientWidth, contentWidth: element.scrollWidth, height: element.clientHeight, contentHeight: element.scrollHeight,
    }))
    if (process.env.BN_CONSENT_SCREENSHOTS) {
      console.log(width, colorScheme, dimensions)
      await popup.screenshot({ path: join(process.env.BN_CONSENT_SCREENSHOTS, 'consent-' + width + '.png'), animations: 'disabled' })
    }
    assert.ok(dimensions.contentWidth <= dimensions.width, 'Consent form has horizontal overflow at ' + width)
    await accept.scrollIntoViewIfNeeded()
    await expect(accept).toBeInViewport({ ratio: 0.99 })
    await expect(cancel).toBeInViewport({ ratio: 0.99 })
    const badge = await popup.locator('.app-version-badge').boundingBox()
    for (const button of [accept, cancel]) {
      const box = await button.boundingBox()
      assert.ok(!badge || badge.y >= box.y + box.height, 'Version badge overlaps controls at ' + width)
    }
    if (width === 320) {
      // Stress the layout without changing the registered client or the real callback origin.
      const fits = await details.evaluateAll(nodes => {
        const original = nodes.map(node => node.textContent)
        const long = 'a'.repeat(60)
        const samples = [long, 'https://' + long + '.example.test', long, long + '@example.test']
        try {
          nodes.forEach((node, i) => { node.textContent = samples[i] })
          return nodes.every(({ parentElement }) => parentElement.scrollWidth <= parentElement.clientWidth)
            && document.querySelector('#main').scrollWidth <= window.innerWidth
        } finally {
          nodes.forEach((node, i) => { node.textContent = original[i] })
        }
      })
      assert.ok(fits, 'Long consent details must wrap on narrow screens')
    }
    await popup.locator('#main').evaluate(element => element.scrollTop = 0)
  }
  assert.equal(decks, undefined)
  await Promise.all([popup.waitForEvent('close'), accept.click()])
  await expect(page.locator('#token')).toHaveText(/^bn_user_test_[\w-]{43}$/)
  await expect(page.locator('#scope')).toHaveText('decks.read')
  await page.locator('#toggle').click()
  await expect(page.locator('#token')).not.toContainText('bn_user_')
  await page.locator('#toggle').click()
  await page.locator('#load').click()
  await expect(page.locator('#summary')).toHaveText('共 105 副 · 公開 69 · 私人 36')
  await expect(page.locator('#decks li')).toHaveCount(105)
  await page.locator('#clear').click()
  await expect(page.locator('#token')).toBeEmpty()
  await expect(page.locator('#decks')).toBeEmpty()
  await page.goto(client + '/example')
  const [consent] = await Promise.all([
    page.waitForEvent('popup'), page.getByRole('button', { name: '使用貓罐子登入' }).click(),
  ])
  await consent.getByRole('button', { name: '同意並繼續' }).click()
  await expect(page.locator('#bn-status')).toHaveText('共 105 副牌組')
  await expect(page.locator('#bn-decks li')).toHaveCount(105)
  assert.ok(!(await page.locator('body').innerText()).includes('bn_user_'))
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  console.log('Local SDK login, consent, token reveal, 105 decks, visibility counts and clearing verified with fixtures.')
} finally {
  await browser.close()
  await app.close()
  store.close()
}
