import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue({ template: { compilerOptions: { isCustomElement: (tag) => tag === 'altcha-widget' } } })],
  server: {
    proxy: Object.fromEntries([
      '/v1', '/v2', '/manage', '/onboarding', '/health', '/llms.txt', '/changelog.md', '/mcp', '/docs/ai', '/legal',
      '/feedback/challenge', '/feedback/receipts', '/feedback/submit', '/internal/feedback', '/.well-known/api-catalog',
    ].map((route) => [route, 'http://127.0.0.1:4174'])),
  },
})
