import { accountDeckPath, deckScope, oidcPaths } from '../shared/oidc.mjs'

// Only public deployment metadata is serialized. The hosting page supplies the public client ID.
export function browserSdk({ issuer, consentOrigin, origin, localClient }) {
  const urls = {
    localClient, main: consentOrigin, check: issuer + '/oauth/popup/', authorize: issuer + oidcPaths.authorize,
    token: issuer + oidcPaths.token, decks: origin + accountDeckPath, scope: deckScope,
  }
  return `(${install.toString()})(window, ${JSON.stringify(urls)});\n`
}

function install(win, urls) {
  const origin = win.location.origin
  const failure = (code) => Object.assign(new Error(code), { code })
  const encode = (bytes) => win.btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
  const random = () => encode(win.crypto.getRandomValues(new Uint8Array(32)))

  async function request(url, options, fallback) {
    let response
    try {
      response = await win.fetch(url, {
        ...options, credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(15000),
      })
    } catch { throw failure('network_error') }
    if (response.status === 429) throw failure('rate_limited')
    if (!response.ok) throw failure(response.status >= 500 ? 'network_error' : fallback)
    if (response.status === 204) return null
    try { return await response.json() } catch { throw failure('invalid_response') }
  }

  function authorize(popup, clientId, state, verifier) {
    return new Promise((resolve, reject) => {
      let finished = false
      let closedAt = 0
      function finish(error, code) {
        if (finished) return
        finished = true
        win.removeEventListener('message', onMessage)
        clearInterval(poll)
        clearTimeout(timeout)
        if (!popup.closed) popup.close()
        if (error) reject(error)
        else resolve(code)
      }
      function onMessage(event) {
        if (event.origin !== urls.main || event.source !== popup) return
        const data = event.data
        if (data?.type !== 'bottleneko:oauth' || data.state !== state) return
        if (data.error === 'access_denied') return finish(failure('access_denied'))
        if (data.error !== undefined || typeof data.code !== 'string' || !/^[\w-]{43}$/.test(data.code)) {
          return finish(failure('invalid_response'))
        }
        finish(null, data.code)
      }
      win.addEventListener('message', onMessage)
      const timeout = setTimeout(() => finish(failure('login_timeout')), 15 * 60000)
      const poll = setInterval(() => {
        // A close can be observed just before the browser dispatches the final message.
        if (!popup.closed) return
        closedAt ||= Date.now()
        if (Date.now() - closedAt >= 500) finish(failure('popup_closed'))
      }, 250)
      async function navigate() {
        await request(urls.check + clientId, {}, 'invalid_client')
        const digest = await win.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
        if (finished || popup.closed) return
        const params = new URLSearchParams({
          client_id: clientId, redirect_uri: origin, response_type: 'code', response_mode: 'web_message',
          scope: urls.scope, state, nonce: random(), code_challenge_method: 'S256',
          code_challenge: encode(new Uint8Array(digest)),
        })
        popup.location.replace(urls.authorize + '?' + params)
      }
      navigate().catch((error) => finish(error.code ? error : failure('network_error')))
    })
  }

  win.BottleNeko = class BottleNeko {
    #clientId
    #session
    #pending = false

    constructor({ clientId } = {}) {
      if (typeof clientId !== 'string' || !/^[0-9a-f-]{36}$/i.test(clientId) || (!origin.startsWith('https://') && origin !== urls.localClient)) {
        throw failure('invalid_client')
      }
      this.#clientId = clientId
    }

    async login() {
      if (this.#pending) throw failure('login_in_progress')
      this.#session = null
      // Open synchronously during the user's click, before the first await.
      const popup = win.open('', '_blank', 'popup,width=490,height=740')
      if (!popup) throw failure('popup_blocked')
      this.#pending = true
      try {
        const state = random()
        const verifier = random()
        const code = await authorize(popup, this.#clientId, state, verifier)
        const token = await request(urls.token, {
          method: 'POST', body: new URLSearchParams({
            client_id: this.#clientId, grant_type: 'authorization_code', redirect_uri: origin, code, code_verifier: verifier,
          }),
        }, 'invalid_token')
        if (token?.scope !== urls.scope || token.token_type !== 'Bearer' || !/^bn_user_(live|test)_[\w-]{43}$/.test(token.access_token)
          || !Number.isInteger(token.expires_in) || token.expires_in < 1 || token.expires_in > 900) throw failure('invalid_response')
        this.#session = { token: token.access_token, until: Date.now() + token.expires_in * 1000 }
        return { accessToken: token.access_token, expiresIn: token.expires_in, scope: token.scope }
      } finally {
        this.#pending = false
        if (!popup.closed) popup.close()
      }
    }

    async getMyDecks() {
      const session = this.#session
      const decks = []
      let cursor = null
      do {
        if (!session || this.#session !== session || Date.now() >= session.until) throw failure('invalid_token')
        const url = new URL(urls.decks)
        url.searchParams.set('limit', '100')
        if (cursor) url.searchParams.set('cursor', cursor)
        const page = await request(url, { headers: { Authorization: 'Bearer ' + session.token } }, 'invalid_token')
        if (this.#session !== session) throw failure('invalid_token')
        if (!Array.isArray(page?.decks) || (page.nextCursor !== null &&
          (!page.nextCursor || typeof page.nextCursor !== 'string' || page.nextCursor === cursor))) throw failure('invalid_response')
        decks.push(...page.decks)
        cursor = page.nextCursor
      } while (cursor)
      return decks
    }
  }
}
