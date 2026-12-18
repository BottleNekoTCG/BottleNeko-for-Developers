import 'dotenv/config'
import { buildApp } from './app.mjs'
import { createApplicationMail } from './application-mail.mjs'
import { createFirebaseOwner } from './firebase-owner.mjs'
import { githubFeedbackPublisherFromEnv } from './github-feedback.mjs'
import { passwordHashPattern } from './security.mjs'

const mode = process.env.BN_MODE ?? 'live'
const passwordHash = process.env.ADMIN_PASSWORD_HASH ?? ''
const origin = new URL(process.env.APP_ORIGIN ?? 'http://127.0.0.1:4174').origin
if (!['test', 'live'].includes(mode)) throw new Error('BN_MODE 必須為 test 或 live。')
if (mode === 'test' && !passwordHashPattern.test(passwordHash)) throw new Error('請設定測試用 ADMIN_PASSWORD_HASH。')
if (mode === 'live' && (!origin.startsWith('https://') || !process.env.WS_DATABASE_URL)) {
  throw new Error('正式模式需要 HTTPS APP_ORIGIN 與唯讀 WS_DATABASE_URL。')
}
const accountConsentOrigin = process.env.ACCOUNT_CONSENT_ORIGIN
if (accountConsentOrigin && new URL(accountConsentOrigin).origin !== accountConsentOrigin) {
  throw new Error('ACCOUNT_CONSENT_ORIGIN 必須為主站來源且不含路徑。')
}
if (accountConsentOrigin && mode === 'live' && !accountConsentOrigin.startsWith('https://')) {
  throw new Error('正式帳號授權需要 HTTPS ACCOUNT_CONSENT_ORIGIN。')
}
const oidcOrigin = process.env.OIDC_ISSUER_ORIGIN
const oidcSigningJwk = process.env.OIDC_SIGNING_JWK
if (oidcOrigin || oidcSigningJwk || accountConsentOrigin) {
  if (!oidcOrigin || !oidcSigningJwk || !accountConsentOrigin || new URL(oidcOrigin).origin !== oidcOrigin
      || oidcOrigin === origin || oidcOrigin === accountConsentOrigin || (mode === 'live' && !oidcOrigin.startsWith('https://'))) {
    throw new Error('OAuth 需要主站來源、簽章金鑰與獨立的發行者來源，正式環境須使用 HTTPS。')
  }
}
const retentionDays = Number(process.env.USAGE_RETENTION_DAYS ?? 30)
if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 365) throw new Error('USAGE_RETENTION_DAYS 必須介於 1 到 365。')

const app = await buildApp({
  mode,
  origin,
  accountConsentOrigin,
  oidc: oidcOrigin ? { origin: oidcOrigin, signingJwk: JSON.parse(oidcSigningJwk) } : undefined,
  passwordHash,
  applicationMail: mode === 'live' ? createApplicationMail() : undefined,
  applicationReviewEmail: mode === 'live' ? process.env.APPLICATION_REVIEW_EMAIL : undefined,
  feedbackSyncKey: mode === 'live' ? process.env.FEEDBACK_SYNC_KEY : undefined,
  githubFeedback: mode === 'live' ? await githubFeedbackPublisherFromEnv(process.env) : undefined,
  firebaseOwner: mode === 'live' ? createFirebaseOwner({
    origin,
    apiKey: process.env.FIREBASE_WEB_API_KEY,
    appId: process.env.FIREBASE_WEB_APP_ID,
    authDomain: process.env.FIREBASE_AUTH_DOMAIN,
    projectId: process.env.FIREBASE_PROJECT_ID,
    ownerUid: process.env.FIREBASE_OWNER_UID,
  }) : undefined,
  tokenEncryptionKey: process.env.TOKEN_ENCRYPTION_KEY,
  filename: process.env.PLATFORM_DATABASE ?? `data/${mode}.sqlite`,
  accountDatabaseUrl: process.env.WS_ACCOUNT_DATABASE_URL || undefined,
  wsDatabaseUrl: process.env.WS_DATABASE_URL,
  secureCookies: origin.startsWith('https://'),
  serveWeb: process.env.BN_API_ONLY !== '1',
  retentionDays,
  logger: true,
})
await app.listen({ host: process.env.HOST ?? '127.0.0.1', port: Number(process.env.PORT ?? 4174) })
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, async () => { await app.close(); process.exit(0) })
