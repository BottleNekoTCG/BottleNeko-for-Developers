// Only previously published method/path pairs are accepted here. New endpoints
// live exclusively under /api. Route internally so POST bodies and credentials
// stay on the original request and quota, validation and logging run once.
export const previousGuidePath = '/v1/docs/guide.md'
const aliases = new Map([
  ['GET /v1/docs', '/api/docs'],
  ['GET /v1/docs/openapi.json', '/api/docs/openapi.json'],
  ['GET ' + previousGuidePath, '/api/docs/guide.md'],
  ['GET /v1/token/usage', '/api/token/usage'],
  ['GET /v1/developer', '/api/developer'],
  ['POST /v1/developer/sdk', '/api/developer/sdk'],
  ['POST /v2/ws/decks/batch', '/api/ws/decks/batch'],
  ['GET /v2/ws/me/decks', '/api/ws/me/decks'],
  ['OPTIONS /v2/ws/me/decks', '/api/ws/me/decks'],
])

export function resolveApiUrl({ method, url }) {
  if (!url.startsWith('/v')) return url
  const end = url.indexOf('?')
  const path = end === -1 ? url : url.slice(0, end)
  const target = aliases.get(method + ' ' + path)
  if (target) return target + url.slice(path.length)
  if (method === 'GET' && /^\/v2\/ws\/decks\/[^/]+$/.test(path)) {
    return '/api' + url.slice('/v2'.length)
  }
  return url
}
