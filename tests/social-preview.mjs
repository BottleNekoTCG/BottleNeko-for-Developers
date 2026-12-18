import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { buildApp } from '../server/app.mjs'
import { hashPassword, secret } from '../server/security.mjs'
import { legalVersion } from '../shared/legal.mjs'

const origin = 'https://developers.example.test'
const crawlers = [
  ['facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)', 'og:image', 630],
  ['Twitterbot/1.0', 'twitter:image', 600],
  ['Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)', 'og:image', 630],
]

// Parse only the raw head. There is no browser, JavaScript, session or external request.
function meta(head, key) {
  const found = [...head.matchAll(new RegExp('<meta (?:name|property)="' + key + '" content="([^"]+)"', 'g'))]
  assert.equal(found.length, 1, key)
  return found[0][1]
}

export async function verifySocialPreviews() {
  const app = await buildApp({
    origin, mode: 'test', filename: ':memory:', serveWeb: true,
    passwordHash: hashPassword(secret()), tokenEncryptionKey: secret(),
  })
  try {
    const robots = await app.inject({ url: '/robots.txt' })
    assert.equal(robots.statusCode, 200)
    assert.ok(robots.body.includes('Sitemap: ' + origin + '/sitemap.xml'))
    assert.ok(!robots.body.includes('Disallow: /'))
    const sitemap = await app.inject({ url: '/sitemap.xml' })
    assert.match(sitemap.headers['content-type'], /application\/xml/)
    const paths = [...sitemap.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => {
      assert.equal(new URL(url).origin, origin)
      return new URL(url).pathname
    })
    assert.deepEqual(paths.sort(), ['/', '/docs', '/docs/ai', '/apply', '/feedback', '/changelog',
      ...['api-usage', 'privacy', 'terms'].map(id => '/legal/' + legalVersion + '/' + id)].sort())
    const titles = new Set()
    for (const path of paths) {
      const response = await app.inject({ url: path + '?utm_source=share-test', headers: { host: 'untrusted.example.test' } })
      assert.equal(response.statusCode, 200)
      const head = response.body.split('</head>')[0]
      assert.ok(!head.includes('share-test') && !head.includes('untrusted.example.test'))
      assert.ok(head.includes('<link rel="canonical" href="' + origin + path + '">'))
      assert.equal(meta(head, 'og:url'), origin + path)
      assert.equal(meta(head, 'og:title'), meta(head, 'twitter:title'))
      assert.ok(head.includes('<title>' + meta(head, 'og:title') + '</title>'))
      assert.equal(meta(head, 'og:description'), meta(head, 'description'))
      assert.equal(meta(head, 'twitter:description'), meta(head, 'description'))
      assert.ok(meta(head, 'robots').includes('max-image-preview:large'))
      titles.add(meta(head, 'og:title'))
    }
    assert.equal(titles.size, paths.length)
    for (const path of ['/admin', '/admin/tokens', '/developer', '/claim', '/recover', '/legal/2026-12-14/terms']) {
      const response = await app.inject({ url: path })
      assert.match(meta(response.body, 'robots'), /^noindex/)
    }
    for (const [agent, key, height] of crawlers) {
      const headers = { 'user-agent': agent }
      const home = await app.inject({ url: '/', headers })
      assert.equal(home.statusCode, 200)
      const head = home.body.split('</head>')[0]
      assert.equal(meta(head, 'twitter:card'), 'summary_large_image')
      assert.equal(meta(head, 'og:image:secure_url'), meta(head, 'og:image'))
      assert.equal(meta(head, 'og:image:width'), '1200')
      assert.equal(meta(head, 'og:image:height'), '630')
      assert.equal(meta(head, 'og:image:type'), 'image/png')
      assert.equal(meta(head, 'twitter:image:alt'), meta(head, 'og:image:alt'))
      const image = new URL(meta(head, key))
      assert.equal(image.origin, origin)
      assert.match(image.search, /^\?v=[a-f0-9]{16}$/)
      for (const suffix of ['', '?v=previous']) {
        const fallback = await app.inject({ url: image.pathname + suffix, headers })
        assert.equal(fallback.statusCode, 200)
        assert.equal(fallback.headers['cache-control'], 'no-store')
      }
      const url = image.pathname + image.search
      for (const method of ['HEAD', 'GET']) {
        const response = await app.inject({ url, method, headers })
        assert.equal(response.statusCode, 200)
        assert.equal(response.headers['content-type'], 'image/png')
        assert.match(response.headers['cache-control'], /^public/)
        assert.equal(response.headers['set-cookie'], undefined)
        if (method === 'HEAD') continue
        const data = response.rawPayload
        assert.equal(image.searchParams.get('v'), createHash('sha256').update(data).digest('hex').slice(0, 16))
        assert.equal(data.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
        assert.equal(data.readUInt32BE(16), 1200)
        assert.equal(data.readUInt32BE(20), height)
        assert.ok(data.length < 5_000_000)
      }
    }
    console.log('Public SEO, sitemap, private noindex and Facebook, X and Discord preview images passed.')
  } finally {
    await app.close()
  }
}
