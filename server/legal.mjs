import { readFile } from 'node:fs/promises'
import { languages, translate } from '../shared/i18n.mjs'
import { languageLinks } from './site-locale.mjs'
import legalText from './legal-text.json' with { type: 'json' }
import MarkdownIt from 'markdown-it'
import { legalDocuments, legalVersion } from '../shared/legal.mjs'

const markdown = new MarkdownIt({ html: false, linkify: false })
const publishedVersions = ['2026-12-14', '2026-12-14-2', '2026-12-14-3', '2026-12-18']

export async function legalPages(legalHead) {
  if (!publishedVersions.includes(legalVersion)) throw new Error('Missing published legal version')
  return Promise.all(publishedVersions.flatMap((version) => legalDocuments.map(async ({ id, title, filename }) => {
    const path = '/legal/' + version + '/'
    const raw = await readFile(new URL('../docs/legal/' + version + '/' + filename, import.meta.url), 'utf8')
    const html = {}
    for (const locale of Object.keys(languages)) {
      const t = text => translate(locale, text)
      const content = locale === 'zh-Hant' ? raw : raw.split('\n').map(line => legalText[line]?.[locale] ?? line).join('\n')
      const body = markdown.render(content.replace(/\]\(([^/)]+\.md)\)/g, (match, file) => {
        const linked = legalDocuments.find((document) => document.filename === file)
        return linked ? '](' + path + linked.id + ')' : match
      }))
      const links = legalDocuments.map((document) =>
        '<a href="' + path + document.id + '"' + (document.id === id ? ' aria-current="page"' : '') + '>' + t(document.title) + '</a>',
      ).join('')
      html[locale] = renderLegalPage(legalHead(path + id, id, title, version, locale), body, links, locale)
    }
    return { id, version, path: path + id, html }
  })))
}

function renderLegalPage(head, body, links, locale) {
  const t = text => translate(locale, text)
  const note = locale === 'zh-Hant' ? '' : '<p>' + t('譯文僅供參考。') + ' <a href="?lang=zh-Hant" lang="zh-Hant">繁體中文原文</a></p>'
  return `<!doctype html>
<html lang="${locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#ffffff">
  ${head}
  <style>
    *{box-sizing:border-box}body{margin:0;padding-bottom:env(safe-area-inset-bottom);overflow-wrap:anywhere;background:#f8f7fb;color:#201a2b;font:16px/1.75 system-ui,sans-serif}
    .frame{max-width:52rem;margin:auto;padding:0 max(1rem,env(safe-area-inset-right)) 0 max(1rem,env(safe-area-inset-left))}
    header{position:sticky;top:0;max-height:40dvh;overflow-y:auto;padding-top:env(safe-area-inset-top);background:#ffffff;border-bottom:1px solid #e8e3ef}nav .frame{display:flex;flex-wrap:wrap;gap:.25rem 1rem;align-items:center;padding-block:.75rem}
    a{color:#4e2b9f;text-underline-offset:.2em}nav a{display:inline-flex;align-items:center;min-height:44px;font-size:.92rem}
    nav .frame>a:first-child{font-weight:700;margin-inline-end:auto;gap:.65rem;text-decoration:none}
    @media (max-width:42rem){nav .frame{gap:0;justify-content:space-between;padding-block:.375rem}nav .frame>a:first-child{width:100%;min-height:50px}}
    @media (prefers-color-scheme:dark){nav img{filter:hue-rotate(24deg) saturate(1.12)}}
    nav a[aria-current]{font-weight:700;color:#201a2b}
    .languages{display:flex;gap:1rem;align-items:center;flex-wrap:wrap}.languages [aria-current]{text-decoration-thickness:3px}
    article{margin:1.5rem 0 2.75rem;padding:clamp(1rem,4vw,2.25rem);background:white;border:1px solid #e8e3ef;border-radius:1rem}
    h1,h2{line-height:1.35}h1{margin:0;font-size:clamp(1.5rem,4vw,2.25rem)}h2{font-size:1.2rem;margin:1.75rem 0 .5rem}p{margin:.5rem 0 .9rem}
    blockquote{color:#696275;border-inline-start:3px solid #e8e3ef;margin:.85rem 0;padding-inline-start:.75rem}
    table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:.91rem}th,td{text-align:left;vertical-align:top;padding:.45rem;border-bottom:1px solid #e8e3ef;overflow-wrap:anywhere}
    th:first-child{width:20%}code{overflow-wrap:anywhere;background:#f3eefb;border-radius:.25rem;padding:.15rem}a:focus-visible{outline:3px solid #9975e5;outline-offset:3px}
  </style>
</head>
<body>
  <header><nav aria-label="${t('法律文件')}"><div class="frame"><a href="/"><img src="/pwa/icon-192.png" alt="" width="40" height="40">${t('BottleNeko 開發者平台')}</a>${links}${languageLinks(locale)}</div></nav></header>
  <main class="frame"><article>${note}${body}</article></main>
</body></html>`
}
