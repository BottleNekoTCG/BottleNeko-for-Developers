// Optional cross-project check. Both real builds run in Chromium, with no external network or test UI.
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, expect } from '@playwright/test'
import { openTopic } from './docs-navigation.mjs'
import { buildApp } from '../server/app.mjs'
import { applyForSdk, capture, localMailbox } from './sdk-application.mjs'
import { secret, hashPassword } from '../server/security.mjs'

if (!process.env.BN_V3_DIR) throw new Error('Set BN_V3_DIR to a local BottleNekoV3 parity build.')
const site = resolve(process.env.BN_V3_DIR)
const { installFirebaseSession } = await import(pathToFileURL(join(site, 'tests/e2e/helpers/installFirebaseSession.ts')))
const origin = 'https://developers.bottleneko.app'
const main = 'https://bottleneko.app'
const issuer = 'https://auth.bottleneko.app'
const partner = 'https://partner.example.test'
const password = secret()
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const account = { name: '登入測試使用者', email: 'login@bottleneko.test', publicId: 'login-user', role: 'user',
  head: '/images/cover.png', cover: null, about: null, updatedAt: '2026-07-26T00:00:00.000Z', heroExpired: null }
const preference = {
  systemLanguage: 'zh-TW', deckFormat: '', deckDefaultName: '', translationLang: 'zh', translationLanguage: 'zh',
  translation: true, showType: 'image', showPrice: true, showStack: true, coverEffect: true,
  filterFavorite: [], filterKeyword: [], deckDefaultGroup: '', theaterMode: false, vibrate: false, coverFollow: false,
}
const { messages, applicationMail, applicationReviewEmail } = localMailbox()
let reads = 0
const app = await buildApp({
  serveWeb: true, applicationMail, applicationReviewEmail,
  origin, accountConsentOrigin: main, mode: 'test', passwordHash: hashPassword(password), filename: ':memory:',
  tokenEncryptionKey: secret(), oidc: { origin: issuer, signingJwk: { ...privateKey.export({ format: 'jwk' }), kid: 'fixture' } },
  verifyAccount: async token => token.endsWith('.test-signature')
    ? { status: 'ok', uid: account.publicId, expiresAt: Date.now() + 3600000 } : { status: 'invalid' },
  accountReader: {
    async list(uid, before, count) {
      assert.equal(uid, account.publicId)
      reads++
      const end = before ?? 106
      return Array.from({ length: Math.min(count, end - 1) }, (_, index) => ({
        id: end - index - 1, code: 'DECK' + (end - index - 1),
        title: index === 0 ? '牌組筆記 ' + (end - 1) : null,
        visibility: (end - index - 1) % 3 === 0 ? 'public' : 'private', updatedAt: new Date(),
      }))
    },
    async close() {},
  },
})
// Playwright routing does not intercept the second hop of HTTP redirects.
// Resolve every name to loopback, including the issuer's 302 to the existing Nuxt build.
const key = privateKey.export({ type: 'pkcs8', format: 'pem' })
const cert = execFileSync('openssl', ['req', '-x509', '-new', '-key', '/dev/stdin', '-subj', '/CN=localhost', '-days', '1'], { input: key })
const page = await readFile(join(site, '.output/public/200.html'))
const local = createServer({ key, cert }, (req, res) => {
  if (req.headers.host === new URL(main).host && req.url.startsWith('/developer/authorize?')) {
    res.writeHead(200, { 'Content-Type': 'text/html' }).end(page)
  } else res.writeHead(404).end()
})
await new Promise(resolve => local.listen(0, '127.0.0.1', resolve))
let browser
try {
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL ?? 'chrome',
    args: ['--no-proxy-server', '--host-resolver-rules=MAP * 127.0.0.1:' + local.address().port],
  })
  let state, website
  const grants = []
  async function intercept(route) {
    const req = route.request()
    const url = new URL(req.url())
    if ([origin, issuer].includes(url.origin)) {
      if (url.pathname === '/oauth/authorize') state = url.searchParams.get('state')
      const headers = { ...await req.allHeaders(), host: url.host }
      const response = await app.inject({ method: req.method(), url: url.pathname + url.search, headers, payload: req.postData() ?? undefined })
      if (url.origin === issuer && url.pathname === '/oauth/token' && req.method() === 'POST' && response.statusCode === 200) {
        const { scope, access_token: value, expires_in: seconds } = response.json()
        grants.push({ scope, seconds, userToken: /^bn_user_test_[\w-]{43}$/.test(value) })
      }
      const out = Object.fromEntries(Object.entries(response.headers).map(([key, value]) => [key, String(value)]))
      return route.fulfill({ status: response.statusCode, headers: out, body: response.rawPayload })
    }
    if (url.origin === 'https://api.bottleneko.app') {
      if (url.pathname === '/auth/me') return route.fulfill({ json: { user: account, preference } })
      return route.fulfill({ json: [] })
    }
    if (url.origin === partner && url.pathname === '/' && website) {
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: website })
    }
    if (url.origin === main) {
      const root = join(site, '.output/public')
      const path = req.isNavigationRequest() ? '200.html' : url.pathname
      return route.fulfill({ path: join(root, path) }).catch(() => route.abort())
    }
    return route.abort()
  }
  async function isolated() {
    const ctx = await browser.newContext({
      ignoreHTTPSErrors: true, serviceWorkers: 'block', locale: 'zh-TW', reducedMotion: 'reduce',
      viewport: { width: 1280, height: 920 },
    })
    ctx.setDefaultTimeout(10000)
    await ctx.route('**/*', intercept)
    return ctx
  }
  const owner = await (await isolated()).newPage()
  const developer = await (await isolated()).newPage()
  assert.equal((await app.inject({ url: '/api/docs' })).statusCode, 401)
  const { html, clientId, token } = await applyForSdk({ owner, developer, origin, partner, messages, password })
  if (process.env.BN_PUBLIC_EXAMPLE === '1') {
    const example = new URL('../examples/bottleneko-login/index.html', import.meta.url)
    const source = await readFile(example, 'utf8')
    assert.equal(source.split('YOUR_SDK_CLIENT_ID').length, 2)
    const offline = await browser.newContext({ offline: true, viewport: { width: 320, height: 760 } })
    const preview = await offline.newPage()
    const requests = []
    preview.on('request', request => {
      if (request.url().startsWith('http')) requests.push(request.url())
    })
    await preview.goto(example.href)
    await preview.getByRole('button', { name: '載入示範牌組' }).click()
    await expect(preview.locator('#bn-decks li')).toHaveCount(2)
    assert.ok(await preview.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await preview.getByRole('button', { name: '清除列表' }).click()
    await expect(preview.locator('#bn-decks li')).toHaveCount(0)
    assert.deepEqual(requests, [])
    await offline.close()
    console.log('Public HTML works offline, renders and clears two fictional decks without HTTP requests.')
    website = source.replace('YOUR_SDK_CLIENT_ID', clientId)
  } else website = html
  const mismatch = await app.inject({ url: '/oauth/popup/' + clientId, headers: {
    host: new URL(issuer).host, origin: 'https://unregistered.example.test',
  } })
  assert.equal(mismatch.statusCode, 403)
  const wrongToken = await app.inject({ url: '/api/ws/me/decks', headers: {
    host: new URL(origin).host, authorization: 'Bearer ' + token,
  } })
  assert.equal(wrongToken.statusCode, 401)
  const context = await isolated()
  await installFirebaseSession(context, { baseUrl: main, displayName: account.name, email: account.email, uid: account.publicId })
  // Keep the V3 helper's Firebase HTTP fixtures, start with a signed-out browser.
  const opener = await context.newPage()
  const sessionControl = await context.newCDPSession(opener)
  await sessionControl.send('Storage.clearDataForOrigin', { origin: main, storageTypes: 'all' })
  await sessionControl.detach()
  context.setDefaultTimeout(7000)
  await opener.goto(partner)
  const login = opener.getByRole('button', { name: '使用貓罐子登入' })
  const list = opener.locator('#bn-decks li')
  // This isolated browser blocks service workers. Dismiss the resulting V3
  // notification via its UI if it overlaps an action in the small popup.
  async function handlePwaNotice(popup) {
    const notice = popup.getByText('PWA 啟用失敗', { exact: true })
    const dismiss = () => popup.getByRole('button', { name: '關閉提示', exact: true }).click()
    await popup.addLocatorHandler(notice, dismiss)
    await popup.getByRole('button', { name: '同意並繼續' }).click({ trial: true })
  }
  for (const button of ['取消', '同意並繼續']) {
    const [popup] = await Promise.all([opener.waitForEvent('popup'), login.click()])
    if (button === '取消') {
      await popup.locator('#login-email').fill(account.email)
      await popup.locator('#login-password').fill('fixture-password')
      await popup.getByRole('button', { name: '登入', exact: true }).click()
    }
    await expect(popup.getByText(/包含私人牌組/)).toBeVisible()
    await expect(popup.getByText(partner, { exact: true })).toBeVisible()
    await expect(popup.getByText('牌組筆記', { exact: true })).toBeVisible()
    assert.equal(reads, 0)
    await handlePwaNotice(popup)
    await capture(popup, '07-consent')
    await Promise.all([popup.waitForEvent('close'), popup.getByRole('button', { name: button }).click()])
    if (button === '取消') {
      await expect(opener.locator('#bn-status')).toContainText('已取消授權')
      await expect(list).toHaveCount(0)
      assert.equal(grants.length, 0)
    }
  }
  await expect(list).toHaveCount(105)
  assert.equal(grants.length, 1)
  assert.equal(grants[0].scope, 'decks.read')
  assert.ok(grants[0].userToken && grants[0].seconds > 0 && grants[0].seconds <= 900)
  await expect(list.filter({ hasText: '私人' })).toHaveCount(70)
  await expect(list.filter({ hasText: '公開' })).toHaveCount(35)
  assert.equal(reads, 2)
  assert.ok(!(await opener.locator('body').innerText()).includes('bn_'))
  await capture(opener, '08-example')
  await openTopic(developer, '限制說明')
  await developer.getByRole('button', { name: '更新用量' }).click()
  await expect(developer.getByText('498 / 500 次', { exact: true })).toBeVisible()
  await owner.goto(origin + '/admin/usage')
  const billed = owner.getByRole('row').filter({ hasText: '/api/ws/me/decks' })
  await expect(billed).toHaveCount(2)
  for (const row of await billed.all()) {
    await expect(row).toContainText('牌組筆記')
    await expect(row.getByText('200', { exact: true })).toBeVisible()
    await expect(row.getByText('1 次', { exact: true })).toBeVisible()
  }
  await capture(owner, '09-usage')
  await developer.getByRole('link', { name: '開發者管理', exact: true }).click()
  await expect(developer.getByText('剩餘 498 次')).toBeVisible()
  await developer.getByRole('button', { name: '鎖定管理' }).click()
  await expect(developer.getByLabel('開發者 token')).toHaveValue('')
  await developer.getByRole('navigation', { name: '主要導覽' }).getByRole('link', { name: 'API 文件' }).click()
  await expect(developer.getByRole('button', { name: '驗證並開啟文件' })).toBeVisible()
  console.log('Unmodified HTML on registered origin: cancellation, consent, 35 public + 70 private, two pages billed.')
  await opener.reload()
  await opener.evaluate(id => { window.bn = new window.BottleNeko({ clientId: id }) }, clientId)
  assert.equal(await opener.evaluate(async () => {
    const open = window.open
    try {
      window.open = () => null
      return await window.bn.login().catch(error => error.code)
    } finally {
      window.open = (...args) => {
        window.popupRef = open(...args)
        return window.popupRef
      }
    }
  }), 'popup_blocked')
  async function begin() {
    const waiting = opener.waitForEvent('popup', { timeout: 5000 })
    await opener.evaluate(() => {
      window.result = window.bn.login().then(value => value.scope, error => error.code)
    })
    const popup = await waiting
    await expect(popup.getByText(/包含私人牌組/)).toBeVisible({ timeout: 10000 })
    await expect(popup.getByText(partner, { exact: true })).toBeVisible()
    await handlePwaNotice(popup)
    return popup
  }
  for (const [button, expected] of [['取消', 'access_denied'], ['同意並繼續', 'decks.read']]) {
    const popup = await begin()
    assert.ok(state)
    assert.equal(await opener.evaluate(({ state, main }) => {
      const data = { type: 'bottleneko:oauth', state, code: 'x'.repeat(43) }
      const reply = { data, origin: main, source: window.popupRef }
      for (const override of [{ origin: main + '.invalid' }, { source: window }, { data: { ...data, state: 'other' } }]) {
        window.dispatchEvent(new MessageEvent('message', { ...reply, ...override }))
      }
      return window.bn.login().catch(error => error.code)
    }, { state, main }), 'login_in_progress')
    await Promise.all([popup.waitForEvent('close', { timeout: 5000 }), popup.getByRole('button', { name: button }).click()])
    assert.equal(await opener.evaluate(() => window.result), expected)
  }
  const decks = await opener.evaluate(() => window.bn.getMyDecks())
  assert.deepEqual(decks.map(deck => deck.code), Array.from({ length: 105 }, (_, i) => 'DECK' + (105 - i)))
  const manage = await context.newPage()
  await manage.goto(main + '/developer/authorize')
  await manage.getByRole('button', { name: /撤銷.*牌組筆記.*私人牌組/ }).click({ timeout: 5000 })
  await manage.getByRole('button', { name: '確認撤銷' }).click()
  await expect(manage.getByText(/已撤銷/)).toBeVisible()
  assert.equal(await opener.evaluate(() => window.bn.getMyDecks().catch(error => error.code)), 'invalid_token')
  await (await begin()).close()
  assert.equal(await opener.evaluate(() => window.result), 'popup_closed')
  console.log('Browser popup: email sign-in, existing session, main-site consent, cancellation, grant, close, private list, revoke, manual close passed.')
} finally {
  await browser?.close()
  local.close()
  await app.close()
}
