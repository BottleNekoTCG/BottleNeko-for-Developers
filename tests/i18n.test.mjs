import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import test from 'node:test'
import { resolveLocale, translate } from '../shared/i18n.mjs'
import en from '../shared/locales/en.json' with { type: 'json' }
import ja from '../shared/locales/ja.json' with { type: 'json' }
import { apiReleases } from '../shared/api-changelog.mjs'
import { feedbackTypes } from '../shared/feedback.mjs'
import { legalDocuments } from '../shared/legal.mjs'
import { documentCatalog } from '../server/catalog.mjs'
import legalText from '../server/legal-text.json' with { type: 'json' }
import { siteLocale } from '../server/site-locale.mjs'
import { renderPage } from '../shared/site-head.mjs'

test('explicit site language precedes saved preference and weighted browser languages', () => {
  assert.equal(resolveLocale('ja', 'en-US'), 'ja')
  assert.equal(resolveLocale(undefined, 'de, ja-JP;q=0.5, en-GB;q=0.8'), 'en')
  assert.equal(resolveLocale(undefined, 'zh-TW, en-US'), 'zh-Hant')
  assert.equal(resolveLocale('invalid', 'en;q=0, fr'), 'zh-Hant')
  assert.equal(resolveLocale(undefined, 'ja-JP, en'), 'ja')
  assert.equal(translate('en', 'untranslated'), 'untranslated')
  const headers = {}
  const reply = { header(key, value) { headers[key] = value; return this } }
  const request = { query: {}, headers: { cookie: 'bn_lang=en', 'accept-language': 'zh-TW' } }
  assert.equal(siteLocale(request, reply), 'en')
  request.query.lang = 'ja'
  assert.equal(siteLocale(request, reply), 'ja')
  assert.match(headers['Set-Cookie'], /^bn_lang=ja;/)
  assert.equal(headers.Vary, 'Cookie, Accept-Language')
  assert.equal(headers['Content-Language'], 'ja')
  request.query.lang = '__proto__'
  assert.equal(siteLocale(request, reply), 'en')
})

test('English and Japanese cover the UI, dynamic API documentation and release notes', async () => {
  assert.deepEqual(Object.keys(ja).sort(), Object.keys(en).sort())
  const markers = s => (s.match(/\{\d+\}/g) ?? []).sort()
  for (const [key, value] of Object.entries(en)) {
    for (const translation of [value, ja[key]]) {
      assert.ok(translation.trim(), key)
      assert.deepEqual(markers(translation), markers(key), key)
    }
  }
  const check = source => {
    if (source && /\p{Script=Han}/u.test(source)) assert.ok(Object.hasOwn(en, source), source)
  }
  const folder = new URL('../src/', import.meta.url)
  for (const file of await readdir(folder)) {
    if (!/\.(vue|js)$/.test(file)) continue
    const source = await readFile(new URL(file, folder), 'utf8')
    for (const match of source.matchAll(/\b(?:t|literal)\('([^']+)'|<Message text="([^"]+)"/g)) {
      check((match[1] ?? match[2]).replaceAll('\\n', '\n').replaceAll('&lt;', '<').replaceAll('&gt;', '>'))
    }
  }
  for (const operation of documentCatalog({}, 'https://example.test', 'test').operations) {
    for (const entry of [operation, ...operation.parameters, ...operation.responses]) {
      [entry.name, entry.description, entry.label].forEach(check)
    }
  }
  for (const release of apiReleases) [release.title, release.migration, ...release.changes].forEach(check)
  feedbackTypes.forEach(check)
})

test('translated legal documents preserve links, table structure and API literals in every version', async () => {
  const folder = new URL('../docs/legal/', import.meta.url)
  const syntax = text => text.match(/\]\([^)]+\)|\x60[^\x60]+\x60|\|/g) ?? []
  for (const version of await readdir(folder, { withFileTypes: true })) {
    if (!version.isDirectory() || !/^\d{4}-/.test(version.name)) continue
    for (const { filename } of legalDocuments) {
      const content = await readFile(new URL(version.name + '/' + filename, folder), 'utf8')
      for (const line of content.split('\n').filter(Boolean)) {
        for (const language of ['en', 'ja']) {
          const translation = legalText[line]?.[language]
          assert.ok(translation, line)
          assert.deepEqual(syntax(translation), syntax(line))
        }
      }
    }
  }
})

test('the HTML shell, social metadata and fallback links use the negotiated locale', async () => {
  const index = await readFile(new URL('../index.html', import.meta.url), 'utf8')
  for (const [lang, social, title] of [['en', 'en_US', 'BottleNeko Developers'], ['ja', 'ja_JP', 'BottleNeko 開発者サイト']]) {
    const html = renderPage(index, 'https://example.test', '/', undefined, lang)
    assert.ok(html.includes('<html lang="' + lang + '">'))
    assert.ok(html.includes('property="og:locale" content="' + social + '"'))
    assert.ok(html.includes('<h1>' + title + '</h1>'))
    assert.ok(html.includes('"inLanguage":"' + lang + '"'))
    assert.doesNotMatch(html, /請啟用 JavaScript|開發者申請/)
  }
})
