import { randomUUID } from 'node:crypto'
import { hash, secret } from './security.mjs'
import { deckScope, oidcScope } from '../shared/oidc.mjs'

const minute = 60_000

export function openAccountGrants(db, { clock, mode, activeToken, tokenByHash, tokenById, tokenByClientId, tokenByPopupId }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS oidc_grants (
      id TEXT PRIMARY KEY,
      app_id TEXT NOT NULL REFERENCES tokens (id) ON DELETE CASCADE,
      redirect_uri TEXT NOT NULL,
      state TEXT NOT NULL,
      challenge TEXT NOT NULL,
      nonce TEXT NOT NULL,
      browser_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      uid TEXT,
      session_expires_at INTEGER,
      code_hash TEXT UNIQUE,
      access_hash TEXT UNIQUE
    );
    CREATE INDEX IF NOT EXISTS oidc_grants_by_app ON oidc_grants (app_id);
    CREATE INDEX IF NOT EXISTS oidc_grants_by_uid ON oidc_grants (uid, app_id);
  `)
  if (!db.pragma('table_info(oidc_grants)').some(({ name }) => name === 'scope')) {
    db.exec("ALTER TABLE oidc_grants ADD COLUMN scope TEXT NOT NULL DEFAULT 'openid'")
  }
  const byAccess = db.prepare('SELECT * FROM oidc_grants WHERE access_hash = ? AND scope = ? AND expires_at > ?')
  const allowed = db.prepare(`SELECT 1 FROM tokens WHERE oauth_popup_origin = ? AND revoked_at IS NULL
    AND paused_at IS NULL AND (expires_at IS NULL OR expires_at > ?) LIMIT 1`)
  const create = db.prepare('INSERT INTO oidc_grants (id, app_id, redirect_uri, state, challenge, nonce, browser_hash, expires_at, scope) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
  const pending = db.prepare('SELECT * FROM oidc_grants WHERE id = ? AND browser_hash = ? AND expires_at > ? AND uid IS NULL')
  const deny = db.prepare('DELETE FROM oidc_grants WHERE id = ?')
  const approve = db.prepare(`UPDATE oidc_grants SET uid = ?, session_expires_at = ?, code_hash = ?, expires_at = ?
    WHERE id = ?`)
  const findCode = db.prepare(`SELECT * FROM oidc_grants WHERE code_hash = ? AND expires_at > ?
    AND app_id = ? AND redirect_uri = ? AND challenge = ? AND scope = ?`)
  const exchange = db.prepare(`UPDATE oidc_grants SET code_hash = NULL, access_hash = ?, expires_at = ? WHERE id = ?`)
  const byUser = db.prepare(`SELECT DISTINCT CASE WHEN g.scope = 'decks.read' THEN t.oauth_popup_client_id
    ELSE t.oauth_client_id END AS clientId, g.scope, t.label AS appName, t.partner AS developer
    FROM oidc_grants g JOIN tokens t ON t.id = g.app_id
    WHERE g.uid = ? AND g.expires_at > ? ORDER BY t.label, t.id`)
  const deleteByUser = db.prepare(`DELETE FROM oidc_grants WHERE uid = ? AND app_id IN
    (SELECT id FROM tokens WHERE revoked_at IS NULL AND
      CASE WHEN oidc_grants.scope = 'decks.read' THEN oauth_popup_client_id ELSE oauth_client_id END = ?)`)
  const deleteByApp = db.prepare('DELETE FROM oidc_grants WHERE app_id = ?')
  const deleteExpired = db.prepare('DELETE FROM oidc_grants WHERE expires_at <= ?')

  function registeredApp(app, redirect, scope, now) {
    const target = scope === deckScope ? app?.oauth_popup_origin : app?.oauth_redirect_uri
    return target && target === redirect && activeToken(app, now) ? app : null
  }

  const start = db.transaction(({ client_id, redirect_uri, state, code_challenge, nonce, scope }, browserHash) => {
    const now = clock()
    const app = registeredApp(scope === deckScope ? tokenByPopupId(client_id) : tokenByClientId(client_id), redirect_uri, scope, now)
    if (!app) return null
    const id = randomUUID()
    create.run(id, app.id, redirect_uri, state, code_challenge, nonce, browserHash, now + 15 * minute, scope)
    return id
  })

  function requestInfo(id, browserHash, now) {
    const grant = pending.get(id, browserHash, now)
    const app = grant && registeredApp(tokenById(grant.app_id), grant.redirect_uri, grant.scope, now)
    return app ? { grant, app } : null
  }

  const conclude = db.transaction((id, browserHash, identity) => {
    const now = clock()
    const info = requestInfo(id, browserHash, now)
    if (!info) return null
    const { grant } = info
    const result = { state: grant.state }
    if (!identity) {
      deny.run(id)
      result.error = 'access_denied'
    } else {
      if (identity.expiresAt <= now) return null
      const code = secret()
      approve.run(identity.uid, identity.expiresAt, hash(code),
        Math.min(now + 3 * minute, identity.expiresAt), id)
      result.code = code
    }
    if (grant.scope === deckScope) {
      return { origin: grant.redirect_uri, message: { type: 'bottleneko:oauth', ...result } }
    }
    const redirect = new URL(grant.redirect_uri)
    redirect.search = new URLSearchParams(result)
    return { redirect: redirect.href }
  })

  const redeem = db.transaction((appHash, input, challenge) => {
    const now = clock()
    const scope = appHash ? oidcScope : deckScope
    const app = appHash ? tokenByHash(appHash) : tokenByPopupId(input.client_id)
    if (appHash && app?.oauth_client_id !== input.client_id) return null
    if (!registeredApp(app, input.redirect_uri, scope, now)) return null
    const grant = findCode.get(hash(input.code), now, app.id, input.redirect_uri, challenge, scope)
    if (!grant) return null
    const expiresAt = Math.min(now + 15 * minute, grant.session_expires_at, app.expires_at ?? Infinity)
    if (expiresAt - now < 1000) return null
    const accountToken = `bn_user_${mode}_${secret()}`
    exchange.run(hash(accountToken), expiresAt, grant.id)
    return {
      accountToken, scope, expiresIn: Math.floor((expiresAt - now) / 1000), expiresAt,
      uid: grant.uid, nonce: grant.nonce, clientId: input.client_id,
      sector: new URL(grant.redirect_uri).hostname,
    }
  })

  return {
    allowsOrigin: (origin) => Boolean(origin && allowed.get(origin, clock())),
    popup(id, origin) {
      return Boolean(registeredApp(tokenByPopupId(id), origin, deckScope, clock()))
    },
    decks(accessHash, origin) {
      const now = clock()
      const grant = byAccess.get(accessHash, deckScope, now)
      if (!grant || (origin !== undefined && grant.redirect_uri !== origin)) return null
      const app = registeredApp(tokenById(grant.app_id), grant.redirect_uri, deckScope, now)
      return app && { app, uid: grant.uid }
    },
    authenticate(id, appHash) {
      const app = tokenByHash(appHash)
      return Boolean(app?.oauth_redirect_uri && app.oauth_client_id === id && activeToken(app, clock()))
    },
    start: (input, browserHash) => start.immediate(input, browserHash),
    info(id, browserHash) {
      const info = requestInfo(id, browserHash, clock())
      if (!info) return null
      const { app, grant } = info
      return {
        appName: app.label, developer: app.partner, callbackOrigin: new URL(grant.redirect_uri).origin,
        ...(grant.scope === deckScope ? { responseMode: 'web_message', scope: deckScope } : {}),
      }
    },
    conclude: (id, browserHash, identity) => conclude.immediate(id, browserHash, identity),
    redeem: (...args) => redeem.immediate(...args),
    list: (uid) => byUser.all(uid, clock()),
    revoke: (uid, clientId) => deleteByUser.run(uid, clientId),
    revokeApp: (clientId) => deleteByApp.run(clientId),
    prune: (now) => deleteExpired.run(now),
  }
}
