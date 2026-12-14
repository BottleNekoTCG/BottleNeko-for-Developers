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
const retentionDays = Number(process.env.USAGE_RETENTION_DAYS ?? 30)
if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 365) throw new Error('USAGE_RETENTION_DAYS 必須介於 1 到 365。')

const app = await buildApp({
  mode,
  origin,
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
  wsDatabaseUrl: process.env.WS_DATABASE_URL,
  secureCookies: origin.startsWith('https://'),
  serveWeb: process.env.BN_API_ONLY !== '1',
  retentionDays,
  logger: true,
})
await app.listen({ host: process.env.HOST ?? '127.0.0.1', port: Number(process.env.PORT ?? 4174) })
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, async () => { await app.close(); process.exit(0) })
