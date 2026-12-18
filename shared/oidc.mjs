export const oidcScope = 'openid'
export const oidcPaths = {
  discovery: '/.well-known/openid-configuration', authorize: '/oauth/authorize', token: '/oauth/token', jwks: '/oauth/jwks',
}
export const deckScope = 'decks.read'
export const accountDeckPath = '/api/ws/me/decks'
