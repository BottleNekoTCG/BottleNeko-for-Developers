import { openTopic } from './docs-navigation.mjs'
// Use the actual mail templates, replacing only the SMTP transport.
import assert from 'node:assert/strict'
import { Script } from 'node:vm'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { createApplicationMail } from '../server/application-mail.mjs'

const applicant = 'developer@example.test'
const reviewer = 'owner@example.test'
const purpose = '使用貓罐子登入，授權後只向本人顯示公開及私人牌組列表。離開頁面即清除，不另行保存。'

export function localMailbox() {
  const messages = []
  const applicationMail = createApplicationMail({
    createTransport: () => ({
      async verify() { return true },
      async sendMail(message) {
        messages.push(message)
        return { accepted: [message.to.address], messageId: String(messages.length) }
      },
    }),
  })
  return { messages, applicationMail, applicationReviewEmail: reviewer }
}

export async function capture(page, name, options = {}) {
  if (process.env.VISUAL_DIR) {
    await page.screenshot({ path: join(process.env.VISUAL_DIR, name + '.png'), maskColor: '#29243d', animations: 'disabled', ...options })
  }
}

export async function applyForSdk({ owner, developer, origin, partner, messages, password }) {
  function mail(subject, recipient) {
    const found = messages.filter(message => message.subject === subject && message.to.address === recipient)
    assert.equal(found.length, 1, subject)
    return found[0].text
  }
  // Keep both test credentials and copied source off the system clipboard.
  await developer.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { async writeText(text) { window.copiedText = text } } })
  })
  await owner.goto(origin + '/admin/applications')
  await owner.getByLabel('管理員密碼').fill(password)
  await owner.getByRole('button', { name: '登入管理台' }).click()
  await expect(owner.getByText('尚無開發者申請')).toBeVisible()
  await owner.getByRole('button', { name: 'Gmail 寄信設定' }).click()
  await owner.getByLabel('Gmail 應用程式密碼').fill('abcd efgh ijkl mnop')
  await owner.getByRole('button', { name: '驗證 Gmail 並儲存' }).click()
  await expect(owner.getByRole('dialog')).toHaveCount(0)

  await developer.goto(origin)
  await developer.getByRole('link', { name: '開發者申請', exact: true }).click()
  await developer.getByLabel('聯絡信箱').fill(applicant)
  const send = developer.getByRole('button', { name: '寄出驗證碼' })
  const submit = developer.getByRole('button', { name: '驗證並提交申請' })
  await expect(send).toBeDisabled()
  await developer.locator('altcha-widget').getByRole('checkbox').click()
  await send.click()
  await expect(developer.getByText(/已寄出驗證信/)).toBeVisible()
  const code = mail('BottleNeko 開發者申請驗證碼', applicant).match(/驗證碼是 (\d{6})。/)[1]
  await developer.getByLabel('開發者或組織').fill('範例工作室')
  await developer.getByLabel('聯絡人').fill('測試開發者')
  await developer.getByLabel('應用名稱').fill('牌組筆記')
  // The initial public API application need not specify any login site.
  await expect(developer.getByLabel('應用網址')).toHaveValue('')
  await developer.getByLabel('預計用途').fill(purpose)
  await developer.getByLabel('預估每日查詢量').fill('500')
  await developer.getByLabel('Email 驗證碼').fill(code)
  await expect(submit).toBeDisabled()
  await developer.getByRole('checkbox', { name: /我同意服務條款/ }).check()
  await capture(developer, '01-apply', { fullPage: true, mask: [developer.getByLabel('Email 驗證碼')] })
  await submit.click()
  await expect(developer.getByRole('heading', { name: '申請已送出' })).toBeVisible()
  await developer.getByRole('button', { name: '複製應用名稱' }).click()
  assert.equal(await developer.evaluate(() => window.copiedText), '牌組筆記')
  await expect.poll(() => messages.length).toBe(3)
  const receipt = mail('BottleNeko 已收到你的開發者申請', applicant)
  const notice = mail('BottleNeko 開發者平台有新的申請', reviewer)
  for (const body of [receipt, notice]) {
    assert.ok(['牌組筆記', purpose].every(value => body.includes(value)))
    assert.ok(!body.includes('/claim#'))
  }
  console.log('Public application, challenge, email code, terms, applicant receipt and owner notification passed.')
  const review = notice.split('\n').find(line => line.startsWith(origin + '/admin/'))
  assert.equal(review, origin + '/admin/applications')
  await owner.goto(review)
  await owner.getByRole('button', { name: '審核', exact: true }).click()
  await expect(owner.getByText(purpose, { exact: true })).toBeVisible()
  await owner.getByRole('button', { name: '核准並設定 token' }).click()
  await expect(owner.getByLabel(/貓罐子登入網站來源/)).toHaveCount(0)
  await expect(owner.getByLabel('每日上限')).toHaveValue('500')
  await capture(owner, '02-approval')
  await owner.getByRole('button', { name: '確認核准並發放' }).click()
  await expect(owner.getByLabel('新 token')).toBeVisible()
  const approval = mail('BottleNeko 開發者申請已核准', applicant)
  assert.equal(messages.length, 4)
  for (const body of [receipt, approval]) {
    assert.ok(body.includes('應用名稱｜牌組筆記'))
    assert.match(body, /補發 token.*原申請的應用名稱.*原聯絡信箱/)
  }
  assert.ok(approval.includes(origin + '/docs'))
  assert.ok(approval.includes(origin + '/developer'))
  const claim = approval.split('\n').find(line => line.startsWith(origin + '/claim#'))
  await developer.goto(claim)
  await developer.getByRole('button', { name: '確認領取' }).click()
  const field = developer.getByLabel('API token')
  await expect(field).toBeVisible()
  const token = await field.inputValue()
  assert.ok(/^bn_test_[\w-]{43}$/.test(token))
  assert.ok(!messages.some(({ text }) => text.includes(token)))
  await capture(developer, '03-claim', { mask: [field] })
  await developer.getByRole('button', { name: '複製 token' }).click()
  assert.ok(await developer.evaluate(value => window.copiedText === value, token))
  await developer.getByRole('link', { name: '前往開發者管理' }).click()
  await expect(developer).toHaveURL(origin + '/developer')
  await expect(developer.locator('meta[name="robots"]')).toHaveAttribute('content', /^noindex/)
  await developer.getByLabel('開發者 token').fill(token)
  await developer.getByRole('button', { name: '進入管理' }).click()
  const website = developer.getByLabel('登入網站來源')
  await expect(website).toHaveValue('')
  await expect(developer.getByLabel('SDK 範例內容')).toHaveCount(0)
  await developer.getByRole('link', { name: '開啟 API 文件' }).click()
  await expect(developer.getByRole('heading', { name: '快速開始', exact: true })).toBeVisible()
  await expect(developer.locator('link[rel="canonical"]')).toHaveAttribute('href', origin + '/docs')
  await expect(developer.locator('meta[name="robots"]')).toHaveAttribute('content', /^index,/)
  await openTopic(developer, '瀏覽器 SDK')
  await expect(developer.getByLabel('SDK 範例內容')).toHaveCount(0)
  await expect(website).toHaveCount(0)
  await developer.getByRole('link', { name: '開發者管理', exact: true }).click()
  await website.fill(partner + '/decks')
  await developer.getByRole('button', { name: '申請並啟用貓罐子登入' }).click()
  await expect(developer.getByRole('alert')).toContainText('HTTPS')
  await website.fill(partner)
  await developer.getByRole('button', { name: '更新用量' }).click()
  await expect(developer.getByRole('alert')).toHaveCount(0)
  await capture(developer, '04-registration', { fullPage: true })
  await developer.getByRole('button', { name: '申請並啟用貓罐子登入' }).click()
  await expect(website).toHaveCount(0)
  await developer.getByRole('button', { name: '複製 clientId' }).click()
  const registeredId = await developer.evaluate(() => window.copiedText)
  assert.ok(/^[a-f0-9-]{36}$/.test(registeredId))
  await capture(developer, '05-registered', { fullPage: true })
  for (const width of [320, 390, 768, 1280]) {
    await developer.setViewportSize({ width, height: 920 })
    assert.ok(await developer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    if (width === 390) {
      await expect(developer.locator('main')).toHaveCount(1)
      await capture(developer, 'developer-mobile')
    }
  }
  await developer.getByRole('link', { name: '開啟 API 文件' }).click()
  await expect(developer.getByLabel('登入網站來源')).toHaveCount(0)
  await expect(developer.getByRole('button', { name: '申請並啟用貓罐子登入' })).toHaveCount(0)
  assert.ok(await developer.evaluate(value =>
    ![location.href, JSON.stringify(history.state), JSON.stringify(localStorage), JSON.stringify(sessionStorage)]
      .some(text => text?.includes(value)), token))
  await expect(developer.getByRole('heading', { name: '快速開始' })).toBeVisible()
  await capture(developer, 'quick-desktop')
  await openTopic(developer, '瀏覽器 SDK')
  await expect(developer.locator('#bottleneko-sdk')).toContainText(partner)
  const example = developer.getByLabel('SDK 範例內容')
  await expect(example).toBeVisible()
  await developer.getByRole('button', { name: '複製 SDK 範例' }).click()
  const html = await developer.evaluate(() => window.copiedText)
  assert.ok(html === await example.textContent() && !html.includes(token))
  assert.ok(html.includes(origin + '/sdk.js'))
  const clientId = html.match(/clientId: "([a-f0-9-]{36})"/)[1]
  assert.equal(clientId, registeredId)
  const picker = developer.locator('.locale-picker select')
  for (const lang of ['en', 'ja', 'zh-Hant']) {
    await picker.selectOption(lang)
    const code = await developer.locator('#bottleneko-sdk pre').filter({ hasText: 'clientId: "' }).textContent()
    assert.ok(code.includes('<html lang="' + lang + '">') && code.includes(clientId) && !code.includes(token))
    const script = code.split('<script type="module">')[1].split('</script>')[0]
    assert.doesNotThrow(() => new Script(script))
  }
  await expect(developer.locator('#bottleneko-sdk h2')).toBeInViewport()
  await capture(developer, '06-sdk')
  const reuse = await developer.context().newPage()
  await reuse.goto(claim)
  await reuse.getByRole('button', { name: '確認領取' }).click()
  await expect(reuse.getByRole('alert')).toContainText('領取連結已使用或失效')
  await reuse.close()
  console.log('Owner approval, one-time claim, duplicate rejection and SDK example copied from locked documentation passed.')
  return { html, clientId, token }
}
