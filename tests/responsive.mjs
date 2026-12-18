import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { legalDocuments, legalVersion } from '../shared/legal.mjs'
import { adminRoutes } from '../shared/admin-routes.mjs'

const widths = [320, 375, 430, 767, 768, 900, 1024, 1440]

async function inspect(page, name) {
  const issues = await page.evaluate(async () => {
    await document.fonts.ready
    const errors = []
    const root = document.documentElement
    if (root.scrollWidth > root.clientWidth) errors.push('page width ' + root.scrollWidth)
    const bars = document.querySelectorAll('.public-header, .public-nav, .sidebar, .sidebar-main, .admin-top, .login-header, body > nav, body > header')
    for (const bar of bars) {
      if (!bar.clientHeight) continue
      const style = getComputedStyle(bar)
      if (bar.matches('.admin-top') && innerWidth <= 767) continue
      if (bar.matches('.sidebar-main') && innerWidth > 767) continue
      if (bar.scrollWidth > bar.clientWidth + 1) errors.push(bar.className + ' horizontal overflow')
      if (style.backgroundColor !== 'rgb(255, 255, 255)') errors.push(bar.className + ' background ' + style.backgroundColor)
    }
    for (const item of document.querySelectorAll('button, nav a, .brand, .developer-link, .field-pair, .lock-card, .surface, form')) {
      if (!item.clientWidth) continue
      if (item.scrollWidth > item.clientWidth + 2) errors.push(item.className + ' overflow by ' + (item.scrollWidth - item.clientWidth))
    }
    const brand = document.querySelector('.brand')
    const neighbor = document.querySelector('.sidebar-bottom') ?? document.querySelector(innerWidth < 768 ? '.developer-link' : '.public-nav')
    if (brand && neighbor && (innerWidth < 768 || !document.querySelector('.sidebar'))
        && brand.getBoundingClientRect().right > neighbor.getBoundingClientRect().left + 1) errors.push('header overlap')
    return errors
  })
  assert.deepEqual(issues, [], name + ' at ' + page.viewportSize().width + 'px: ' + issues.join(', '))
}

// Check actual positions after scrolling. A sticky rule alone does not prevent
// the parent grid from stretching a sidebar to the full height of a table.
export async function checkNavigation(page) {
  const problems = await page.evaluate(() => {
    const errors = []
    const mobile = matchMedia('(max-width: 767px)').matches
    const header = document.querySelector('.public-header, .login-header, .sidebar, body > nav, body > header')
    const sidebar = document.querySelector('.sidebar')
    const before = header.getBoundingClientRect()
    const start = window.scrollY
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
    const after = header.getBoundingClientRect()
    if (Math.abs(after.top) > 1 || after.bottom > innerHeight + 1) errors.push('navigation left viewport')
    if (before.width !== after.width || after.left < -1 || after.right > innerWidth + 1) errors.push('navigation width')
    if (sidebar && !mobile) {
      if (Math.abs(after.height - innerHeight) > 1) errors.push('stretched sidebar')
      const top = document.querySelector('.admin-top').getBoundingClientRect()
      if (Math.abs(top.top) > 1 || Math.abs(top.left - after.right) > 1) errors.push('misaligned admin header')
    }
    if (mobile) {
      const tabs = document.querySelector('.sidebar-main, .public-nav')
      if (tabs && Math.abs(tabs.getBoundingClientRect().bottom - innerHeight) > 1) errors.push('bottom tabs moved')
    }
    const index = document.querySelector('.manual-sidebar')
    if (index && index.getBoundingClientRect().top < after.bottom - 1) errors.push('docs menu behind header')
    window.scrollTo({ top: start, behavior: 'instant' })
    return errors
  })
  assert.deepEqual(problems, [], page.viewportSize().width + 'px: ' + problems.join(', '))
}

export async function checkTheme(page) {
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#ffffff')
  const logo = page.locator('.brand-icon')
  const light = await logo.evaluate(el => getComputedStyle(el).filter)
  const navigationColors = () => page.locator('.brand small, .public-nav a, .developer-link').evaluateAll(items =>
    items.map(item => {
      const style = getComputedStyle(item)
      return [style.color, style.backgroundColor]
    }))
  const colors = await navigationColors()
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(logo).not.toHaveCSS('filter', light)
  assert.deepEqual(await navigationColors(), colors, 'Only the logo image should change with the system theme')
  await inspect(page, 'dark navigation')
  await page.emulateMedia({ colorScheme: 'light' })
  await inspect(page, 'light navigation')
}

// Use the existing in-memory fixtures. No live credentials or API calls.
export async function reviewLayouts(browser, origin, owner, docs) {
  const page = await browser.newPage({ locale: 'zh-TW', colorScheme: 'dark', reducedMotion: 'reduce' })
  const publicPaths = ['/', '/apply', '/claim', '/recover', '/docs', '/docs/ai', '/developer', '/admin', '/changelog', '/feedback',
    ...legalDocuments.map(({ id }) => '/legal/' + legalVersion + '/' + id)]
  const admin = await owner.context().newPage()
  const failures = []
  async function review(target, name) {
    await checkSizes(target, name)
    const picker = target.locator('.locale-picker select')
    if (await picker.count()) {
      for (const locale of ['en', 'ja']) {
        await picker.selectOption(locale)
        await expect(target.locator('html')).toHaveAttribute('lang', locale)
        await checkSizes(target, locale + '-' + name, true)
      }
      await picker.selectOption('zh-Hant')
    } else {
      await expect(target.locator('.languages')).toBeVisible()
      for (const locale of ['en', 'ja', 'zh-Hant']) {
        await target.locator('.languages a[lang=' + locale + ']').click()
        await expect(target.locator('html')).toHaveAttribute('lang', locale)
        if (locale !== 'zh-Hant') await checkSizes(target, locale + '-' + name, true)
      }
    }
  }
  async function checkSizes(target, name, localized = false) {
    for (const width of widths) {
      await target.setViewportSize({ width, height: width === 767 ? 390 : 820 })
      for (const colorScheme of localized ? ['light'] : ['light', 'dark']) {
        await target.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
        try {
          await inspect(target, name + ' ' + colorScheme)
          if (colorScheme === 'light') await checkNavigation(target)
        } catch (error) { failures.push(name + ' ' + error.message.split('\n')[0]) }
      }
      if (process.env.VISUAL_DIR && [375, 1440].includes(width)) {
        await target.screenshot({ path: process.env.VISUAL_DIR + '/' + name + '-' + width + '.png', animations: 'disabled' })
      }
    }
  }
  try {
    for (const path of publicPaths) {
      await page.goto(origin + path)
      await expect(page.locator('h1').first()).toBeVisible()
      await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#ffffff')
      await review(page, path.slice(1).replaceAll('/', '-') || 'home')
    }
    await page.route('**/manage/auth-config', route => route.fulfill({ json: {
      kind: 'firebase', firebase: { projectId: 'demo-layout', authDomain: 'demo-layout.firebaseapp.com', apiKey: 'layout-only', appId: 'layout-only' },
    } }))
    await page.goto(origin + '/admin')
    for (const provider of ['Google', 'Apple']) {
      await expect(page.getByRole('button', { name: '使用 ' + provider + ' 登入' })).toBeEnabled()
    }
    await expect(page.getByLabel('BottleNeko 電子郵件')).toBeVisible()
    await review(page, 'admin-firebase')
    for (const [name, path] of Object.entries(adminRoutes)) {
      await admin.goto(origin + path)
      await expect(admin.locator('.sidebar')).toBeVisible()
      await review(admin, name)
    }
    const topics = await docs.locator('#manual-index a').evaluateAll(links => links.map(link => link.hash))
    assert.ok(topics.length >= 13)
    for (const hash of topics) {
      await docs.goto(origin + '/docs' + hash)
      await expect(docs.locator('.manual-body > section:visible')).toHaveCount(1)
      await expect(docs.locator('#manual-index [aria-current]')).toHaveAttribute('href', hash)
      await review(docs, 'guide-' + hash.slice(1))
    }
    for (const [width, height] of [[320, 568], [767, 390]]) {
      await docs.setViewportSize({ width, height })
      const menu = docs.locator('.menu-toggle')
      await menu.click()
      const panel = await docs.locator('#manual-index').boundingBox()
      const tabs = await docs.locator('.public-nav').boundingBox()
      assert.ok(panel.height > 90 && panel.y + panel.height <= tabs.y, 'Document index must fit above tabs')
      await menu.click()
    }
    await docs.locator('.developer-link').click()
    await expect(docs.locator('.developer-panel')).toBeVisible()
    await review(docs, 'developer-panel')
    await docs.locator('.developer-panel a[href="/docs"]').click()
    await expect(docs.locator('#start')).toBeVisible()
    console.log('Layout audit:', publicPaths.length, 'public pages, Firebase login, developer panel,', Object.keys(adminRoutes).length, 'admin pages,', topics.length, 'topics at', widths.length, 'widths for zh-Hant (light and dark), en and ja.')
    assert.equal(failures.length, 0, failures.join('\n'))
  } finally {
    await page.close()
    await admin.close()
    await docs.setViewportSize({ width: 393, height: 852 })
    await docs.emulateMedia({ colorScheme: 'light' })
  }
}
