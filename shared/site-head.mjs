import { pageInfo, siteName } from './site-pages.mjs'

const imageAlt = 'BottleNeko 開發者平台首頁，包含 API 申請入口、串接步驟與授權示意圖'
const escape = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

export function renderHead(site, path, images, info = pageInfo(path)) {
  const canonical = escape(site + path)
  const title = escape(info.title)
  const description = escape(info.description)
  const image = escape(images['home.png'])
  const tags = [
    `<title>${title}</title>`,
    `<meta name="description" content="${description}">`,
    `<meta name="robots" content="${info.robots}">`,
    `<link rel="canonical" href="${canonical}">`,
    '<meta property="og:type" content="website">',
    '<meta property="og:locale" content="zh_TW">',
    `<meta property="og:site_name" content="${siteName}">`,
    `<meta property="og:url" content="${canonical}">`,
    `<meta property="og:title" content="${title}">`,
    `<meta property="og:description" content="${description}">`,
    `<meta property="og:image" content="${image}">`,
    ...(site.startsWith('https://') ? [`<meta property="og:image:secure_url" content="${image}">`] : []),
    '<meta property="og:image:type" content="image/png">',
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    `<meta property="og:image:alt" content="${imageAlt}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${title}">`,
    `<meta name="twitter:description" content="${description}">`,
    `<meta name="twitter:image" content="${escape(images['home-x.png'])}">`,
    `<meta name="twitter:image:alt" content="${imageAlt}">`,
  ]
  if (path === '/') {
    const website = { '@context': 'https://schema.org', '@type': 'WebSite', name: siteName, url: site + '/', inLanguage: 'zh-Hant' }
    tags.push(`<script type="application/ld+json">${JSON.stringify(website).replaceAll('<', '\\u003c')}</script>`)
  }
  return tags.join('\n    ')
}

// Vite renders the standalone build. Fastify fills the same slot for each route
// with the configured origin and content-versioned image URLs.
export function renderPage(html, site, path, images = {
  'home.png': site + '/social/home.png', 'home-x.png': site + '/social/home-x.png',
}) {
  const slot = /<!--site-head-->[\s\S]*?<!--\/site-head-->/
  if (!slot.test(html)) throw new Error('Missing site-head in index.html')
  return html.replace(slot, () => '<!--site-head-->' + renderHead(site, path, images) + '<!--/site-head-->')
}
