import { createRemoteJWKSet, errors, jwtVerify } from 'jose'

const providers = new Set(['google.com', 'apple.com', 'password'])
const invalidTokenErrors = new Set([
  'ERR_JWT_EXPIRED', 'ERR_JWT_INVALID', 'ERR_JWT_CLAIM_VALIDATION_FAILED', 'ERR_JWS_INVALID',
  'ERR_JWS_SIGNATURE_VERIFICATION_FAILED', 'ERR_JOSE_ALG_NOT_ALLOWED', 'ERR_JWKS_NO_MATCHING_KEY',
])
const firebaseKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'), {
  timeoutDuration: 5000, cacheMaxAge: 300_000, cooldownDuration: 15_000,
})

export function createFirebaseOwner(config, dependencies = {}) {
  const { apiKey, appId, authDomain, ownerUid, projectId, origin } = config
  if (!apiKey || !appId || !/^[a-z\d][a-z\d-]*$/.test(projectId ?? '')
      || authDomain !== projectId + '.firebaseapp.com' || !ownerUid || ownerUid.length > 128) {
    throw new Error('請設定主站的 Firebase Web 設定與唯一管理員 UID。')
  }
  const keys = dependencies.keys ?? firebaseKeys
  const issuer = 'https://securetoken.google.com/' + projectId
  const lookup = new URL('https://identitytoolkit.googleapis.com/v1/accounts:lookup')
  lookup.searchParams.set('key', apiKey)
  const fetchAccount = dependencies.fetch ?? fetch

  async function verify(idToken, now, maxAgeSeconds, requireOwner) {
    let decoded
    try {
      const result = await jwtVerify(idToken, (header, token) => {
        if (!header.kid) throw new errors.JWSInvalid('Missing Firebase key ID')
        return keys(header, token)
      }, {
        algorithms: ['RS256'], audience: projectId, issuer,
        requiredClaims: ['exp', 'iat', 'sub', 'auth_time'],
        currentDate: new Date(now), maxTokenAge: 3600,
      })
      decoded = result.payload
    } catch (error) {
      if (invalidTokenErrors.has(error.code)) return { status: 'invalid' }
      throw error
    }
    if (decoded.aud !== projectId || typeof decoded.sub !== 'string' || !decoded.sub || decoded.sub.length > 128) {
      return { status: 'invalid' }
    }
    if ((requireOwner && decoded.sub !== ownerUid) || decoded.firebase?.tenant || !providers.has(decoded.firebase?.sign_in_provider)) {
      return { status: 'denied' }
    }
    const timestamp = Math.floor(now / 1000)
    if (!Number.isSafeInteger(decoded.auth_time) || decoded.auth_time > timestamp || timestamp - decoded.auth_time > maxAgeSeconds) {
      return { status: 'stale' }
    }
    const response = await fetchAccount(lookup, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Referer: origin + '/' },
      body: JSON.stringify({ idToken }),
      signal: AbortSignal.timeout(5000),
    })
    if (response.status === 400 || response.status === 401) return { status: 'invalid' }
    if (!response.ok) throw new Error('Firebase account lookup failed')
    const { users } = await response.json()
    const user = users?.[0]
    if (users?.length !== 1 || user.localId !== decoded.sub || user.disabled || Number(user.validSince ?? 0) > decoded.auth_time) {
      return { status: 'invalid' }
    }
    return { status: 'ok', uid: decoded.sub, expiresAt: decoded.exp * 1000 }
  }

  return {
    ownerUid,
    publicConfig: { apiKey, appId, authDomain, projectId },
    async verify(idToken, now, maxAgeSeconds) {
      const result = await verify(idToken, now, maxAgeSeconds, true)
      return result.status === 'ok' ? { status: 'ok', expiresAt: result.expiresAt } : result
    },
    verifyAccount: (idToken, now) => verify(idToken, now, Infinity, false),
  }
}
