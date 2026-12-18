import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { renderPage } from './shared/site-head.mjs'
import { publicPages, privatePages } from './shared/site-pages.mjs'
import { adminRoutes } from './shared/admin-routes.mjs'

export default defineConfig({
  plugins: [
    vue({ template: { compilerOptions: { isCustomElement: (tag) => tag === 'altcha-widget' } } }),
    {
      name: 'bottleneko-site-head',
      transformIndexHtml(html, { server, originalUrl }) {
        const origin = server?.resolvedUrls?.local[0] ?? 'https://developers.bottleneko.app'
        const url = new URL(origin)
        const path = new URL(originalUrl || '/', url).pathname
        const known = Object.hasOwn(publicPages, path) || Object.hasOwn(privatePages, path) || Object.values(adminRoutes).includes(path)
        return renderPage(html, url.origin, known ? path : '/')
      },
    },
  ],
  server: {
    proxy: Object.fromEntries([
      '/robots.txt', '/sitemap.xml', '/api', '/v1', '/v2', '/sdk.js', '/manage', '/onboarding', '/health', '/llms.txt', '/changelog.md', '/mcp', '/docs/ai', '/legal',
      '/feedback/challenge', '/feedback/receipts', '/feedback/submit', '/internal/feedback', '/.well-known/api-catalog',
    ].map((route) => [route, 'http://127.0.0.1:4174'])),
  },
})
