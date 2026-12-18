import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { renderHead, renderPage } from '../shared/site-head.mjs'
import { publicPages, siteName } from '../shared/site-pages.mjs'
import { legalDocuments, legalVersion } from '../shared/legal.mjs'

const legalDescriptions = {
  terms: '開發者資格、應用授權與服務條款。',
  'api-usage': 'API 使用限制、資料處理、商用授權及配額規範。',
  privacy: '申請資料、使用紀錄與帳號授權資料的蒐集、用途、保存及權利行使方式。',
}
// Use the configured public origin only. Never reflect request headers, query strings or credentials.
export async function registerSeo(app, origin, serveWeb) {
  const site = new URL(origin).origin
  const images = {}
  for (const file of ['home.png', 'home-x.png']) {
    const path = '/social/' + file
    images[file] = site + path
    if (!serveWeb) continue
    const data = await readFile(new URL('../dist' + path, import.meta.url))
    const revision = createHash('sha256').update(data).digest('hex').slice(0, 16)
    images[file] += '?v=' + revision
    // During a rollout the request can reach an instance serving another revision.
    app.get(path, async (request, reply) => reply
      .header('Cache-Control', request.query.v === revision ? 'public, max-age=86400' : 'no-store')
      .type('image/png').send(data))
  }

  const urls = [...Object.keys(publicPages), '/docs/ai', ...legalDocuments.map(({ id }) => '/legal/' + legalVersion + '/' + id)]
  const sitemap = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map(path => '  <url><loc>' + site + path + '</loc></url>'),
    '</urlset>',
  ].join('\n')
  app.get('/sitemap.xml', async (_request, reply) => reply.type('application/xml; charset=utf-8').send(sitemap))
  app.get('/robots.txt', async (_request, reply) => reply.type('text/plain; charset=utf-8')
    .send('User-agent: *\nAllow: /\n\nSitemap: ' + site + '/sitemap.xml\n'))

  return {
    page: (html, path, locale) => renderPage(html, site, path, images, locale),
    aiHead: locale => renderHead(site, '/docs/ai', images, {
      title: 'AI 串接指南｜' + siteName, description: 'BottleNeko 開發者平台的 AI、MCP 和機器可讀文件入口。',
      robots: 'index, follow, max-image-preview:large',
    }, locale),
    legalHead: (path, id, title, version, locale) => renderHead(site, path, images, {
      title: title + '｜' + siteName, description: siteName + '的' + legalDescriptions[id],
      robots: version === legalVersion ? 'index, follow, max-image-preview:large' : 'noindex, follow',
    }, locale),
  }
}
