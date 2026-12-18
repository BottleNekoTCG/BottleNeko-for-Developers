import { siteLocale } from './site-locale.mjs'
import { translate } from '../shared/i18n.mjs'
import { readFile, readdir } from 'node:fs/promises'
import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import Fastify, { LogController } from 'fastify'
import { z } from 'zod'
import { hash, readCookie, secret, tokenPattern, verifyPassword } from './security.mjs'
import { createFixtureReader, createPostgresReader, deckCardList, deckResponse, deckText } from './decks.mjs'
import { batchDeckLimit, deckCodePattern, deckFormats, developerApiVersion, documentCatalog, openApi, publicDeckOperations, usageOperation } from './catalog.mjs'
import { discoveryHeaders, machineChangelog, machineGuide, publicAiIndex, publicAiPage, publicApiCatalog } from './machine-docs.mjs'
import { createBottleNekoMcp } from './mcp.mjs'
import { resolveApiUrl } from './api-compat.mjs'
import { adminRoutes } from '../shared/admin-routes.mjs'
import { openStore, recoveryVerificationContext } from './store.mjs'
import { applicationSender } from './application-mail.mjs'
import { applicationChallenge } from './application-challenge.mjs'
import { registerSeo } from './seo.mjs'
import { publicPages, privatePages } from '../shared/site-pages.mjs'
import { legalPages } from './legal.mjs'
import { legalVersion } from '../shared/legal.mjs'
import { changelogMarkdownPath } from '../shared/api-changelog.mjs'
import { feedbackPath, feedbackRepository, feedbackTypes } from '../shared/feedback.mjs'
import { feedbackPublisher } from './feedback-publisher.mjs'
import { applicationMailbox } from '../shared/application-identity.mjs'
import { recoveryClaimPrefix, recoveryPath } from '../shared/token-recovery.mjs'
import { createAccountReader, registerAccountDecks } from './account-decks.mjs'
import { accountRedirect, popupOrigin, createOidcIssuer, registerAccountRoutes } from './account-routes.mjs'
import { oidcPaths } from '../shared/oidc.mjs'

const paths = [...Object.keys(publicPages), ...Object.keys(privatePages), ...Object.values(adminRoutes)]
const batchConcurrency = 4
const daySeconds = 24 * 60 * 60
const adminSessionLifetime = 400 * daySeconds
const pwaFiles = {
  '/manifest.webmanifest': 'application/manifest+json; charset=utf-8',
  '/sw.js': 'text/javascript; charset=utf-8',
  '/pwa/offline.js': 'text/javascript; charset=utf-8',
  '/pwa/offline.html': 'text/html; charset=utf-8',
  '/pwa/icon-180.png': 'image/png',
  '/pwa/icon-192.png': 'image/png',
  '/pwa/icon-512.png': 'image/png',
  '/pwa/maskable-512.png': 'image/png',
}
const loginSchema = z.object({ password: z.string().min(1).max(256) }).strict()
const firebaseProofSchema = z.object({ idToken: z.string().max(16_384).regex(/^[\w-]+\.[\w-]+\.[\w-]+$/) }).strict()
const claimSchema = z.object({ code: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict()
const sdkRegistrationSchema = z.object({ origin: popupOrigin }).strict()
const reissueSchema = z.object({ tokenId: z.uuid() }).strict()
const mailSetupSchema = z.object({
  appPassword: z.string().transform((value) => value.replace(/\s/g, '')).pipe(z.string().regex(/^[a-zA-Z0-9]{16}$/)),
}).strict()
const deckCode = new RegExp(deckCodePattern)
const batchSchema = z.object({ codes: z.array(z.string().regex(deckCode)).min(1).max(batchDeckLimit) }).strict()
const txtFlag = z.enum(['true', 'false']).transform((value) => value === 'true').optional()
const outputSchema = z.object({
  format: z.enum(deckFormats).optional(), group: txtFlag, rare: txtFlag, en: txtFlag,
}).strict()
const tokenSchema = z.object({
  label: z.string().trim().min(1).max(80),
  partner: z.string().trim().min(1).max(120),
  contact: z.string().trim().max(160),
  purpose: z.string().trim().max(500),
  commercial: z.boolean().optional(),
  oauth_popup_origin: popupOrigin.nullable().optional(),
  oauth_redirect_uri: accountRedirect.nullable().optional(),
  scopes: z.array(z.string().max(80)).max(16).optional(), // Accept payloads from management tabs opened before this release.
  minute_limit: z.number().int().min(1).max(10000),
  day_limit: z.number().int().min(1).max(1000000),
  expires_at: z.number().int().min(1).max(8_640_000_000_000_000).nullable(),
}).strict().transform(({ scopes: _previousScopes, ...settings }) => settings)
const invitationSchema = z.object({ partner: z.string().trim().min(1).max(120) }).strict()
const applicationEmail = z.string().trim().toLowerCase().max(160).pipe(z.email())
const applicationSchema = z.object({
  partner: z.string().trim().min(1).max(120),
  contact_name: z.string().trim().min(1).max(80),
  contact_email: applicationEmail,
  service: z.string().trim().min(1).max(80),
  website: z.union([z.literal(''), z.url({ protocol: /^https?$/ }).max(250)]),
  purpose: z.string().trim().min(1).max(500),
  daily_estimate: z.number().int().min(1).max(1000000).nullable(),
  commercial: z.boolean().default(false),
  commercial_details: z.string().trim().max(1000).optional(),
}).strict()
const sendVerificationSchema = z.object({
  email: applicationEmail, challenge: z.string().min(1).max(4096), purpose: z.literal('recovery').optional(),
}).strict()
const verificationProof = { verificationId: z.uuid(), verificationCode: z.string().regex(/^\d{6}$/) }
const submitApplicationSchema = z.object({
  application: applicationSchema, ...verificationProof,
  legalVersion: z.string().max(32).optional(),
}).strict()
const requestRecoverySchema = z.object({
  email: applicationEmail, service: applicationSchema.shape.service, ...verificationProof,
}).strict()
const usageSchema = z.object({
  id: z.uuid().optional(),
  result: z.enum(['success', 'error', 'limited']).optional(),
  limit: z.coerce.number().int().min(1).max(250).default(100),
  before: z.coerce.number().int().min(1).optional(),
}).strict()
const feedbackSchema = z.object({
  id: z.uuid(),
  type: z.enum(feedbackTypes),
  title: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(2400),
  challenge: z.string().min(1).max(4096),
}).strict()
const feedbackCompletionSchema = z.object({
  id: z.uuid(), lease: z.uuid(), number: z.number().int().positive().safe(),
}).strict()

export async function buildApp(config) {
  const { origin, passwordHash, firebaseOwner, applicationMail, tokenEncryptionKey, mode, filename, retentionDays = 30, secureCookies = true, serveWeb = false } = config
  const applicationReviewEmail = applicationEmail.parse(config.applicationReviewEmail || applicationSender)
  if (mode === 'live' && !firebaseOwner) throw new Error('正式管理台需要 Firebase 管理員身分。')
  const clock = config.clock ?? Date.now
  const issuer = config.oidc && await createOidcIssuer({ ...config.oidc, subjectKey: tokenEncryptionKey, clock })
  const issuerHost = issuer ? new URL(issuer.origin).host : null
  const botProtection = applicationChallenge(tokenEncryptionKey)
  const feedbackChallenge = applicationChallenge(tokenEncryptionKey, 'feedback')
  const feedbackKey = config.feedbackSyncKey
  if (feedbackKey && !/^[A-Za-z0-9_-]{43}$/.test(feedbackKey)) throw new Error('FEEDBACK_SYNC_KEY must be a separate 32-byte base64url key')
  const credential = firebaseOwner ? hash(`firebase:${firebaseOwner.publicConfig.projectId}:${firebaseOwner.ownerUid}`) : hash(passwordHash)
  const cookieName = secureCookies ? '__Host-bn_admin' : 'bn_admin'
  const cookieOptions = `Path=/; HttpOnly; SameSite=Strict${secureCookies ? '; Secure' : ''}`
  const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
  const adminCsp = firebaseOwner && csp
    .replace("script-src 'self'", "script-src 'self' https://apis.google.com")
    .replace("connect-src 'self'", "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com")
    .concat(`; frame-src https://${firebaseOwner.publicConfig.authDomain}`)
  const reader = config.reader ?? (mode === 'test' ? createFixtureReader() : createPostgresReader(config.wsDatabaseUrl))
  const accountReader = config.accountReader ?? (config.accountDatabaseUrl && createAccountReader(config.accountDatabaseUrl))
  const verifyAccount = config.verifyAccount ?? (firebaseOwner?.verifyAccount && ((token) => firebaseOwner.verifyAccount(token, clock())))
  const popupEnabled = Boolean(accountReader && issuer && verifyAccount && config.accountConsentOrigin)
  const store = openStore(filename, { mode, retentionDays, tokenEncryptionKey, clock })
  store.prune()
  const pruneTimer = setInterval(() => {
    try { store.prune() } catch { app.log.error('Data retention cleanup failed') }
  }, 60 * 60 * 1000).unref()

  const app = Fastify({
    rewriteUrl: resolveApiUrl,
    bodyLimit: 24 * 1024,
    logger: config.logger ?? false,
    logController: new LogController({ disableRequestLogging: true }),
    requestIdHeader: false,
    genReqId: () => randomUUID(),
  })
  const mcp = createBottleNekoMcp(app, { origin, mode, issuer: issuer?.origin })
  const publisher = config.githubFeedback && feedbackPublisher({ store, github: config.githubFeedback, logger: app.log })
  const allowedMcpHost = new URL(origin).host
  let submissionMailTimer
  let submissionMailRun
  let submissionMailerClosing = false
  app.decorateRequest('access', null)
  app.decorateRequest('session', null)
  app.addHook('onReady', async () => {
    publisher?.start()
    if (!applicationMail?.sendSubmission && !applicationMail?.sendRecovery) return
    submissionMailTimer = setInterval(kickSubmissionMail, 30_000).unref()
    kickSubmissionMail()
  })
  app.addHook('onClose', async () => {
    submissionMailerClosing = true
    clearInterval(submissionMailTimer)
    clearInterval(pruneTimer)
    await submissionMailRun
    await publisher?.close()
    await mcp.close()
    await accountReader?.close()
    await reader.close()
    store.close()
  })
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    reply.header('Referrer-Policy', 'no-referrer')
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('X-Frame-Options', 'DENY')
    reply.header('Content-Security-Policy', csp)
    if (secureCookies) reply.header('Strict-Transport-Security', 'max-age=31536000')
    const path = request.url.split('?', 1)[0]
    if (request.headers.host?.toLowerCase() === issuerHost && !path.startsWith('/oauth/') && path !== oidcPaths.discovery) {
      return error(reply, 404, 'NOT_FOUND', '找不到對應的服務。')
    }
  })
  app.addHook('onSend', async (request, reply, payload) => {
    if (request.access?.tracked) {
      try { store.finish(request.id, reply.statusCode, Math.round(reply.elapsedTime)) }
      catch { request.log.error('Usage event could not be finalized') }
    }
    return payload
  })

  function error(reply, status, code, message) {
    return reply.code(status).send({ error: { code, message } })
  }

  function validate(schema, data, reply) {
    const parsed = schema.safeParse(data)
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path.join('.')
      error(reply, 400, 'INVALID_INPUT', field ? `請檢查欄位 ${field}。` : '請檢查送出的資料。')
      return null
    }
    return parsed.data
  }

  async function sameOrigin(request, reply) {
    if (request.headers.origin !== origin) return error(reply, 403, 'INVALID_ORIGIN', '請從平台網站進行操作。')
  }

  function setAdminCookie(reply, session, maxAge = adminSessionLifetime) {
    reply.header('Set-Cookie', `${cookieName}=${session}; ${cookieOptions}; Max-Age=${maxAge}`)
  }

  function readAdminSession(request) {
    const session = readCookie(request.headers.cookie, cookieName)
    return session && /^[A-Za-z0-9_-]{43}$/.test(session) ? session : undefined
  }

  async function admin(request, reply) {
    if (!['GET', 'HEAD'].includes(request.method)) {
      await sameOrigin(request, reply)
      if (reply.sent) return
    }
    const session = readAdminSession(request)
    const expiresAt = session ? store.sessionExpiresAt(session, credential) : undefined
    if (expiresAt === undefined) {
      return error(reply, 401, 'ADMIN_REQUIRED', '請先登入管理台。')
    }
    request.session = session
    // Renew active sessions at most once a day, including valid sessions issued before this release.
    const now = clock()
    if (expiresAt <= now + (adminSessionLifetime - daySeconds) * 1000
        && store.extendSession(session, credential, expiresAt, now + adminSessionLifetime * 1000)) {
      setAdminCookie(reply, session)
    }
  }

  async function verifyAdminLogin(request, reply) {
    const data = validate(firebaseOwner ? firebaseProofSchema : loginSchema, request.body, reply)
    if (!data) return null
    const identity = hash(request.ip)
    const wait = store.reserveLogin(identity)
    if (wait) {
      reply.header('Retry-After', wait)
      error(reply, 429, 'LOGIN_RATE_LIMITED', '驗證嘗試過多，請稍後再試。')
      return null
    }
    if (!firebaseOwner) {
      if (await verifyPassword(data.password, passwordHash)) {
        store.clearLogin(identity)
        return true
      }
      error(reply, 401, 'INVALID_CREDENTIALS', '測試管理員密碼錯誤。')
      return null
    }
    let proof
    try { proof = await firebaseOwner.verify(data.idToken, clock(), 300) }
    catch {
      request.log.error('Firebase owner verification unavailable')
      error(reply, 503, 'AUTH_UNAVAILABLE', '目前無法驗證 BottleNeko 帳號，請稍後重試。')
      return null
    }
    if (proof.status === 'denied') {
      error(reply, 403, 'OWNER_REQUIRED', '此 BottleNeko 帳號沒有管理台權限。')
      return null
    }
    if (proof.status !== 'ok' || proof.expiresAt - clock() < 1000) {
      error(reply, 401, 'FRESH_SIGN_IN_REQUIRED', '請重新驗證你的 BottleNeko 帳號。')
      return null
    }
    store.clearLogin(identity)
    return true
  }

  function publicIp(request) {
    const forwarded = request.headers['cf-connecting-ip']
    // The live origin is bound to loopback and receives public traffic through Cloudflare Tunnel.
    return mode === 'live' && typeof forwarded === 'string' && isIP(forwarded) ? forwarded : request.ip
  }

  function limit(reply, identity, count, window) {
    const wait = store.reserveLogin(hash(identity), count, window)
    if (!wait) return false
    reply.header('Retry-After', wait)
    error(reply, 429, 'APPLICATION_RATE_LIMITED', '操作次數過多，請稍後再試。')
    return true
  }

  function limitPublic(request, reply, action, max) {
    return limit(reply, action + ':' + publicIp(request), max)
  }

  async function feedbackBot(request, reply) {
    const key = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '')?.[1]
    if (!feedbackKey || !key || !timingSafeEqual(Buffer.from(key), Buffer.from(feedbackKey))) {
      return error(reply, 401, 'FEEDBACK_BOT_REQUIRED', '此功能需要回饋 bot 憑證。')
    }
  }

  function feedbackReceipt(id, row) {
    if (row.issue_number === null) return { id, status: 'queued' }
    return { id, status: 'published', issueUrl: feedbackRepository + '/issues/' + row.issue_number }
  }

  app.get(feedbackPath + '/challenge', async (request, reply) => {
    if (!feedbackKey && !publisher) return error(reply, 503, 'FEEDBACK_UNAVAILABLE', '回饋暫時無法送出。')
    if (limitPublic(request, reply, 'feedback-challenge', 20)) return
    return feedbackChallenge.issue()
  })
  app.post(feedbackPath + '/submit', { preHandler: sameOrigin }, async (request, reply) => {
    if (!feedbackKey && !publisher) return error(reply, 503, 'FEEDBACK_UNAVAILABLE', '回饋暫時無法送出。')
    const data = validate(feedbackSchema, request.body, reply)
    if (!data) return
    if (/(?<![A-Za-z0-9_-])bn_(?:live|test)_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/.test(data.title + '\n' + data.description)) {
      return error(reply, 400, 'FEEDBACK_CONTAINS_TOKEN', '請先移除回饋中的 BottleNeko token。')
    }
    if (limitPublic(request, reply, 'feedback-submit', 12)) return
    const challenge = await feedbackChallenge.verify(data.challenge)
    if (!challenge) return error(reply, 400, 'CHALLENGE_INVALID', '請重新完成人機驗證。')
    if (limit(reply, 'feedback-global', 60, daySeconds * 1000)) return
    const saved = store.addFeedback({ ...data, challenge, version: developerApiVersion })
    if (!saved) return error(reply, 409, 'CHALLENGE_USED', '這次人機驗證已使用，請重新驗證。')
    const receipt = publisher ? await publisher.waitForReceipt(data.id, saved) : saved
    return reply.code(receipt.issue_number === null ? 202 : 201).send(feedbackReceipt(data.id, receipt))
  })
  app.get(feedbackPath + '/receipts/:id', async (request, reply) => {
    if (limitPublic(request, reply, 'feedback-receipt', 60)) return
    const id = validate(z.uuid(), request.params.id, reply)
    if (!id) return
    const saved = store.feedbackReceipt(id)
    if (!saved) return error(reply, 404, 'FEEDBACK_NOT_FOUND', '找不到這筆回饋紀錄。')
    return feedbackReceipt(id, saved)
  })
  app.get('/internal/feedback/status', { preHandler: feedbackBot }, async () => ({
    pending: store.pendingFeedback(), publisher: publisher ? 'github-app' : 'github-actions',
  }))
  app.post('/internal/feedback/claim', { preHandler: feedbackBot }, async (_request, reply) => {
    if (publisher) return reply.code(204).send()
    const item = store.claimFeedback()
    return item ?? reply.code(204).send()
  })
  app.post('/internal/feedback/complete', { preHandler: feedbackBot }, async (request, reply) => {
    const completion = validate(feedbackCompletionSchema, request.body, reply)
    if (!completion) return
    if (!store.completeFeedback(completion)) return error(reply, 409, 'FEEDBACK_LEASE_EXPIRED', '這筆回饋已處理或需要重新取得。')
    return { status: 'published' }
  })

  const mailReady = () => Boolean(applicationMail && store.hasMailPassword())

  function kickSubmissionMail() {
    if ((!applicationMail?.sendSubmission && !applicationMail?.sendRecovery) || submissionMailerClosing || submissionMailRun) return
    submissionMailRun = drainSubmissionMail().catch(() => {
      app.log.error('Application submission mail queue failed')
    }).finally(() => { submissionMailRun = undefined })
  }

  async function drainSubmissionMail() {
    if (!mailReady()) return
    for (let index = 0; index < 12 && !submissionMailerClosing; index++) {
      const recovery = applicationMail.sendRecovery ? store.claimRecoveryMail() : null
      if (recovery) {
        let sent = false
        try {
          await applicationMail.sendRecovery(store.readMailPassword(), {
            id: recovery.id, to: recovery.recipient, service: recovery.service, expiresAt: recovery.expiresAt,
            claimUrl: `${origin}/claim#${recoveryClaimPrefix}${recovery.code}`,
          })
          sent = true
        } catch {
          app.log.warn('Token recovery request email was not confirmed by Gmail')
        }
        store.finishRecoveryMail(recovery, sent)
        continue
      }
      const job = applicationMail.sendSubmission ? store.claimSubmissionMail() : null
      if (!job) return
      let sent = false
      try {
        await applicationMail.sendSubmission(store.readMailPassword(), {
          ...job,
          to: job.audience === 'owner' ? applicationReviewEmail : job.submission.contact_email,
          reviewUrl: origin + adminRoutes.applications,
        })
        sent = true
      } catch {
        app.log.warn({ audience: job.audience }, 'Application submission email was not confirmed by Gmail')
      }
      store.finishSubmissionMail(job, sent)
    }
  }

  async function deliverApproval(id, log) {
    if (!applicationMail || !store.hasMailPassword()) return 'queued'
    const delivery = store.beginDelivery(id)
    if (delivery.status !== 'ready') return delivery.status
    try {
      await applicationMail.send(store.readMailPassword(), {
        id, to: delivery.to, service: delivery.service, expiresAt: delivery.expiresAt,
        reissued: delivery.reissued,
        claimUrl: `${origin}/claim#${delivery.code}`,
        docsUrl: `${origin}/docs`,
        commercialApproval: delivery.commercialApproval,
        legalUrl: `${origin}/legal/${legalVersion}/api-usage`,
      })
    } catch {
      log.warn('Application approval email was not confirmed by Gmail')
      store.finishDelivery(id, delivery.attempt, false)
      return 'failed'
    }
    store.finishDelivery(id, delivery.attempt, true)
    return 'sent'
  }

  function authorize(route, { readInput, includeUsage = false } = {}) {
    return async (request, reply) => {
      reply.header('X-Request-Id', request.id)
      const match = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')
      const token = match?.[1]
      const expectedPrefix = `bn_${mode}_`
      if (!token || !tokenPattern.test(token) || !token.startsWith(expectedPrefix)) {
        reply.header('WWW-Authenticate', 'Bearer')
        return error(reply, 401, 'INVALID_TOKEN', 'Token 無效或已停用。')
      }
      const input = readInput?.(request)
      request.access = store.authorize({
        tokenHash: hash(token), requestId: request.id, method: request.method, route,
        charged: input?.codes.length ?? 0, includeUsage,
      })
      const decision = request.access
      if (decision.remaining !== undefined) reply.header('X-Daily-Quota-Remaining', decision.remaining)
      if (decision.status === 401) {
        reply.header('WWW-Authenticate', 'Bearer')
        return error(reply, 401, 'INVALID_TOKEN', 'Token 無效或已停用。')
      }
      if (decision.status === 429) {
        reply.header('Retry-After', decision.retryAfter)
        return error(reply, 429, 'RATE_LIMITED', '已達此 token 的用量上限。')
      }
    }
  }

  async function trustedMcpRequest(request, reply) {
    if (request.headers.host?.toLowerCase() !== allowedMcpHost || (request.headers.origin && request.headers.origin !== origin)) {
      return error(reply, 403, 'INVALID_ORIGIN', '請使用開發者平台的 MCP 網址。')
    }
  }

  function applicationInvite(request, reply) {
    const match = /^Invite (bn_inv_(?:live|test)_[A-Za-z0-9_-]{43})$/i.exec(request.headers.authorization ?? '')
    if (!match?.[1].startsWith(`bn_inv_${mode}_`)) {
      error(reply, 404, 'INVITATION_UNAVAILABLE', '請使用 BottleNeko 管理員提供的申請連結。')
      return null
    }
    const invitationHash = hash(match[1])
    const invitation = store.readInvitation(invitationHash)
    if (!invitation || invitation.status === 'expired' || invitation.status === 'revoked') {
      error(reply, 404, 'INVITATION_UNAVAILABLE', '這份邀請已失效。請聯絡 BottleNeko 管理員。')
      return null
    }
    return { invitationHash, invitation }
  }

  app.get('/health', async () => ({ status: 'ok', mode }))
  app.get(changelogMarkdownPath, async (_request, reply) => reply.type('text/markdown; charset=utf-8').send(machineChangelog(origin)))
  const seo = await registerSeo(app, origin, serveWeb)
  for (const { id, version, path, html } of await legalPages(seo.legalHead)) {
    if (version === legalVersion) app.get('/legal/' + id, async (request, reply) => {
      siteLocale(request, reply)
      return reply.redirect(path)
    })
    app.get(path, async (request, reply) => reply.type('text/html; charset=utf-8').send(html[siteLocale(request, reply)]))
  }
  app.get('/manage/auth-config', async () => firebaseOwner
    ? { kind: 'firebase', firebase: firebaseOwner.publicConfig }
    : { kind: 'test' })
  app.post('/manage/session', { preHandler: sameOrigin }, async (request, reply) => {
    if (!await verifyAdminLogin(request, reply)) return
    const previous = readAdminSession(request)
    if (previous) store.deleteSession(previous)
    const session = secret()
    store.saveSession(session, credential, clock() + adminSessionLifetime * 1000)
    setAdminCookie(reply, session)
    return { authenticated: true }
  })
  app.delete('/manage/session', { preHandler: sameOrigin }, async (request, reply) => {
    const session = readAdminSession(request)
    if (session) store.deleteSession(session)
    setAdminCookie(reply, '', 0)
    return { authenticated: false }
  })
  app.get('/manage/dashboard', { preHandler: admin }, async () => ({ mode, ...store.overview() }))
  app.get('/manage/applications', { preHandler: admin }, async () => ({
    applications: store.listApplications(),
    mail: { sender: applicationSender, configured: mailReady() },
  }))
  app.put('/manage/applications/mail', { preHandler: admin }, async (request, reply) => {
    const data = validate(mailSetupSchema, request.body, reply)
    if (!data) return
    if (!applicationMail) return error(reply, 503, 'MAIL_UNAVAILABLE', '此環境未啟用 Gmail 寄信。')
    const identity = 'mail-setup:' + request.session
    if (limit(reply, identity)) return
    try { await applicationMail.verify(data.appPassword) }
    catch { return error(reply, 502, 'GMAIL_VERIFY_FAILED', '無法驗證 Gmail。請確認寄件帳號的應用程式密碼後再試。') }
    if (!store.sessionExpiresAt(request.session, credential)) return error(reply, 401, 'ADMIN_REQUIRED', '請先登入管理台。')
    store.setMailPassword(data.appPassword)
    store.clearLogin(hash(identity))
    kickSubmissionMail()
    return { sender: applicationSender, configured: true }
  })
  app.post('/manage/applications/mail/check', { preHandler: admin }, async (request, reply) => {
    if (!mailReady()) return error(reply, 503, 'MAIL_UNAVAILABLE', '請先完成 Gmail 寄信設定。')
    if (limit(reply, 'mail-check:' + request.session, 3, 60_000)) return
    try { await applicationMail.verify(store.readMailPassword()) }
    catch { return error(reply, 502, 'GMAIL_VERIFY_FAILED', 'Gmail 連線或寄件帳號驗證失敗。請檢查設定後再試。') }
    return { reachable: true, sender: applicationSender }
  })
  app.post('/manage/applications/invitations', { preHandler: admin }, async (request, reply) => {
    const data = validate(invitationSchema, request.body, reply)
    if (!data) return
    const { plaintext, expiresAt } = store.createInvitation(data.partner)
    return reply.code(201).send({ link: `${origin}/apply#${plaintext}`, expiresAt })
  })
  app.post('/manage/applications/:id/revoke-invitation', { preHandler: admin }, async (request, reply) => {
    if (!store.revokeInvitation(request.params.id)) return error(reply, 409, 'INVITATION_UNAVAILABLE', '這份邀請已提交或失效。')
    return { status: 'revoked' }
  })
  for (const [action, state, status] of [['reject', 'rejected', 'rejected'], ['withdraw', 'revoked', 'withdrawn']]) {
    app.post('/manage/applications/:id/' + action, { preHandler: admin }, async (request, reply) => {
      if (!store.closeApplication(request.params.id, state)) return error(reply, 409, 'APPLICATION_UNAVAILABLE', '這筆申請已處理、已逾期或尚未提交。')
      return { status }
    })
  }
  app.post('/manage/applications/:id/approve', { preHandler: admin }, async (request, reply) => {
    const data = validate(tokenSchema, request.body, reply)
    if (!data) return
    if (data.expires_at !== null && data.expires_at <= clock()) return error(reply, 400, 'INVALID_EXPIRY', '到期時間必須在未來。')
    const result = store.approveApplication(request.params.id, data)
    if (!result) return error(reply, 409, 'APPLICATION_UNAVAILABLE', '這筆申請已處理或尚未提交。')
    if (result.alreadyIssued) return error(reply, 409, 'APPLICATION_TOKEN_ALREADY_ISSUED', '這個應用已有有效或暫停中的 token。請查閱原申請，並確認是否需要換發。')
    if (result.requiresPurpose) return error(reply, 400, 'COMMERCIAL_PURPOSE_REQUIRED', '請填寫要在書面通知列明的商用核准用途。')
    if (result.requiresAcceptance) return error(reply, 400, 'LEGAL_ACCEPTANCE_REQUIRED', '請先請申請人重送已同意條款的申請。')
    const delivery = await deliverApproval(request.params.id, request.log)
    return reply.code(201).send({ ...result, delivery })
  })
  app.post('/manage/applications/:id/email', { preHandler: admin }, async (request, reply) => {
    if (!applicationMail || !store.hasMailPassword()) return error(reply, 503, 'MAIL_UNAVAILABLE', '請先完成 Gmail 寄信設定。')
    const delivery = await deliverApproval(request.params.id, request.log)
    if (delivery === 'unavailable') return error(reply, 409, 'DELIVERY_UNAVAILABLE', '找不到可寄送的核准通知，或 token 已經失效。')
    return { delivery }
  })
  app.post('/manage/applications/:id/reissue', { preHandler: admin }, async (request, reply) => {
    const data = validate(reissueSchema, request.body, reply)
    if (!data) return
    if (!mailReady()) return error(reply, 503, 'MAIL_UNAVAILABLE', '請先完成 Gmail 寄信設定。')
    if (!store.recoverApplicationToken(request.params.id, data.tokenId)) {
      return error(reply, 409, 'REISSUE_UNAVAILABLE', '目前無法換發。請重新整理，確認 token 仍可使用且已有領取紀錄。')
    }
    const delivery = await deliverApproval(request.params.id, request.log)
    return { delivery }
  })
  app.get('/onboarding/application', { exposeHeadRoute: false }, async (request, reply) => {
    const access = applicationInvite(request, reply)
    if (access) return access.invitation
  })
  function pendingInvitation(request, reply) {
    if (!request.headers.authorization) return { invitationHash: null }
    const access = applicationInvite(request, reply)
    if (!access) return null
    if (access.invitation.status !== 'invited') {
      error(reply, 409, 'APPLICATION_SUBMITTED', '這份表單已送出。')
      return null
    }
    return access
  }
  app.get('/onboarding/verification', async () => ({ available: mailReady() }))
  app.get('/onboarding/challenge', async (request, reply) => {
    if (!mailReady()) return error(reply, 503, 'MAIL_UNAVAILABLE', '申請驗證信暫時無法寄出。')
    if (limitPublic(request, reply, 'application-challenge', 30)) return
    return botProtection.issue()
  })
  app.post('/onboarding/verification', { preHandler: sameOrigin }, async (request, reply) => {
    const payload = validate(sendVerificationSchema, request.body, reply)
    if (!payload) return
    const recovery = payload.purpose === 'recovery'
    const access = recovery ? { invitationHash: recoveryVerificationContext } : pendingInvitation(request, reply)
    if (!access) return
    if (!mailReady()) return error(reply, 503, 'MAIL_UNAVAILABLE', '申請驗證信暫時無法寄出，請稍後再試。')
    if (limitPublic(request, reply, 'application-code-ip', 12)) return
    const challenge = await botProtection.verify(payload.challenge)
    if (!challenge) return error(reply, 400, 'CHALLENGE_INVALID', '請重新完成人機驗證。')
    const code = randomInt(1_000_000).toString().padStart(6, '0')
    const result = store.startEmailVerification({ challenge, email: payload.email, invitationHash: access.invitationHash, code })
    if (!result) return error(reply, 400, 'CHALLENGE_INVALID', '請重新完成人機驗證。')
    const recipient = applicationMailbox(payload.email)
    if (limit(reply, 'application-code-email:' + recipient, 3) || limit(reply, 'application-code-global', 100, 86_400_000)) return
    try { await applicationMail.sendVerification(store.readMailPassword(), { to: payload.email, code, recovery }) }
    catch {
      request.log.warn('Application verification email was not confirmed by Gmail')
      return error(reply, 503, 'MAIL_UNAVAILABLE', 'Gmail 暫時無法寄出驗證信，請稍後重試。')
    }
    store.markVerificationSent(result.id)
    return reply.code(201).send({ verificationId: result.id, expiresAt: result.expiresAt })
  })
  app.post('/onboarding/application', { preHandler: sameOrigin }, async (request, reply) => {
    const access = pendingInvitation(request, reply)
    if (!access) return
    const payload = validate(submitApplicationSchema, request.body, reply)
    if (!payload) return
    if (!payload.legalVersion) return error(reply, 400, 'LEGAL_ACCEPTANCE_REQUIRED', '請閱讀適用條款並勾選同意。')
    if (payload.legalVersion !== legalVersion) return error(reply, 409, 'LEGAL_VERSION_MISMATCH', '條款已更新，請重新載入申請表並閱讀新版條款。')
    if (payload.application.commercial && !payload.application.commercial_details) {
      return error(reply, 400, 'COMMERCIAL_DETAILS_REQUIRED', '請說明商用流程，以及資料如何展示、保存或提供給第三方。')
    }
    if (limitPublic(request, reply, 'application-submit', 30)) return
    const { commercial, commercial_details, ...application } = payload.application
    const submission = commercial ? { ...application, commercial, commercial_details } : application
    const outcome = store.submitVerifiedApplication(payload.verificationId, payload.verificationCode, access.invitationHash, submission, legalVersion)
    if (outcome === 'invalid') return error(reply, 400, 'EMAIL_CODE_INVALID', '驗證碼錯誤、已失效或不符合此信箱。請檢查驗證碼，或重新寄送。')
    if (outcome === 'closed') {
      return error(reply, 409, 'INVITATION_UNAVAILABLE', '邀請已使用或失效，請重新載入頁面。')
    }
    if (outcome !== 'pending') return { status: outcome }
    kickSubmissionMail()
    return reply.code(201).send({ status: 'pending' })
  })
  app.post('/onboarding/recovery', { preHandler: sameOrigin }, async (request, reply) => {
    const payload = validate(requestRecoverySchema, request.body, reply)
    if (!payload) return
    if (!mailReady() || !applicationMail.sendRecovery) {
      return error(reply, 503, 'MAIL_UNAVAILABLE', '補發領取信暫時無法寄出，請稍後再試。')
    }
    if (limitPublic(request, reply, 'application-recovery', 12)) return
    if (!store.requestTokenRecovery(payload)) {
      return error(reply, 400, 'EMAIL_CODE_INVALID', '驗證碼錯誤、已失效或不符合此信箱。請檢查驗證碼，或重新寄送。')
    }
    kickSubmissionMail()
    return reply.code(202).send({ status: 'received' })
  })
  app.post('/onboarding/claim', { preHandler: sameOrigin }, async (request, reply) => {
    if (limitPublic(request, reply, 'application-claim')) return
    const payload = validate(claimSchema, request.body, reply)
    if (!payload) return
    const claim = store.claimApplication(payload.code)
    if (!claim) return error(reply, 404, 'CLAIM_UNAVAILABLE', '領取連結已使用或失效。')
    return claim
  })
  app.get('/manage/usage', { preHandler: admin }, async (request, reply) => {
    const args = validate(usageSchema, request.query, reply)
    if (args) return store.usage(args)
  })
  app.get('/manage/tokens/:id/history', { preHandler: admin }, async (request) => ({ events: store.audit(request.params.id) }))
  app.post('/manage/tokens/:id/reveal', { preHandler: admin }, async (request, reply) => {
    const plaintext = store.revealToken(request.params.id)
    if (!plaintext) return error(reply, 404, 'TOKEN_SECRET_UNAVAILABLE', '這把 token 只有雜湊紀錄。換發後即可在此查看新 token。')
    return { plaintext }
  })
  app.post('/manage/tokens', { preHandler: admin }, async (request, reply) => {
    const data = validate(tokenSchema, request.body, reply)
    if (!data) return
    if (data.commercial) return error(reply, 400, 'COMMERCIAL_APPROVAL_REQUIRED', '請從開發者申請審核頁核發商用 token。')
    if (data.expires_at !== null && data.expires_at <= clock()) return error(reply, 400, 'INVALID_EXPIRY', '到期時間必須在未來。')
    return reply.code(201).send(store.create(data))
  })
  app.put('/manage/tokens/:id', { preHandler: admin }, async (request, reply) => {
    const data = validate(tokenSchema, request.body, reply)
    if (!data) return
    const token = store.edit(request.params.id, data)
    if (!token) return error(reply, 404, 'TOKEN_UNAVAILABLE', '找不到可管理的 token。')
    if (token.requiresApplication) return error(reply, 400, 'COMMERCIAL_APPROVAL_REQUIRED', '請從開發者申請審核頁核准商用。')
    return { token }
  })
  app.post('/manage/tokens/:id/:action', { preHandler: admin }, async (request, reply) => {
    const { id, action } = request.params
    if (!['pause', 'resume', 'revoke', 'rotate'].includes(action)) return error(reply, 404, 'UNKNOWN_ACTION', '找不到此操作。')
    const result = store.change(id, action)
    if (!result) return error(reply, 404, 'TOKEN_UNAVAILABLE', '找不到可管理的 token。')
    return result
  })

  const discoveryLinks = discoveryHeaders(origin)
  app.get('/.well-known/api-catalog', async (_request, reply) => reply
    .header('Link', discoveryLinks)
    .type('application/linkset+json')
    .send(publicApiCatalog(origin)))
  app.get('/llms.txt', async (_request, reply) => reply
    .header('Link', discoveryLinks)
    .type('text/plain; charset=utf-8')
    .send(publicAiIndex(origin)))
  app.get('/docs/ai', async (request, reply) => {
    const locale = siteLocale(request, reply)
    return reply
      .header('Link', discoveryLinks)
      .type('text/html; charset=utf-8')
      .send(publicAiPage(seo.aiHead(locale), locale))
  })
  app.get('/api/developer', { exposeHeadRoute: false, preHandler: authorize('/api/developer', { includeUsage: true }) }, async (request) => {
    const { label, minuteLimit, dayLimit, expiresAt, usage, popupRegistration, oauthPopupOrigin, oauthPopupClientId } = request.access
    return { label, minuteLimit, dayLimit, expiresAt, usage, popupEnabled, oauthPopupOrigin, oauthPopupClientId,
      popupRegistration: popupEnabled ? popupRegistration : 'disabled' }
  })
  app.post('/api/developer/sdk', { preHandler: [sameOrigin, authorize('/api/developer/sdk')] }, async (request, reply) => {
    if (!popupEnabled) return error(reply, 404, 'SDK_UNAVAILABLE', '此環境尚未開放貓罐子登入。')
    const { tokenId } = request.access
    if (limit(reply, 'sdk-registration:' + tokenId, 10)) return
    const data = sdkRegistrationSchema.safeParse(request.body)
    if (!data.success) return error(reply, 400, 'INVALID_INPUT', '請填入完整的 HTTPS 網站來源，不含路徑、查詢參數或結尾斜線。')
    const result = store.registerSdk(tokenId, data.data.origin)
    if (result.status === 401) return error(reply, 401, 'INVALID_TOKEN', 'Token 無效或已停用。')
    if (result.status === 403) return error(reply, 403, 'SDK_LOCKED', '管理員已停用此應用的貓罐子登入。如需重新啟用，請聯絡管理員。')
    if (result.status === 409) return error(reply, 409, 'SDK_ALREADY_REGISTERED', '此應用已登記其他網站。如需變更，請聯絡管理員。')
    return { popupRegistration: 'active', oauthPopupOrigin: data.data.origin, oauthPopupClientId: result.clientId }
  })
  app.get('/api/docs', { exposeHeadRoute: false, preHandler: authorize('/api/docs') }, async (request) => documentCatalog(request.access, origin, mode, issuer?.origin ?? null, popupEnabled))
  app.get('/api/docs/guide.md', { exposeHeadRoute: false, preHandler: authorize('/api/docs/guide.md') }, async (_request, reply) => {
    return reply.type('text/markdown; charset=utf-8').send(machineGuide(origin, issuer?.origin))
  })
  app.get('/api/docs/openapi.json', { exposeHeadRoute: false, preHandler: authorize('/api/docs/openapi.json') }, async (_request, reply) => {
    reply.header('Content-Disposition', 'attachment; filename="bottleneko-openapi.json"')
    return openApi(origin, mode, issuer?.origin)
  })
  app.get(usageOperation.path, { exposeHeadRoute: false, preHandler: authorize(usageOperation.path, { includeUsage: true }) }, async (request) => request.access.usage)
  registerAccountDecks(app, {
    store, reader: popupEnabled ? accountReader : null, issuer, consentOrigin: config.accountConsentOrigin,
    origin, mode, error, validate, tokenEncryptionKey,
  })
  registerAccountRoutes(app, {
    accounts: store.accounts, consentOrigin: config.accountConsentOrigin, issuer,
    verifyAccount, popupEnabled,
    mode, error, validate, limitPublic,
  })
  app.route({
    method: ['GET', 'DELETE'], url: '/mcp', exposeHeadRoute: false,
    preHandler: [trustedMcpRequest, authorize('/mcp')],
    handler: async (_request, reply) => reply.header('Allow', 'POST').code(405).send(),
  })
  app.post('/mcp', { preHandler: [trustedMcpRequest, authorize('/mcp')] }, async (request, reply) => {
    if (request.body?.method === 'subscriptions/listen') return reply.header('Allow', 'POST').code(405).send()
    const headers = new Headers()
    for (const [name, value] of Object.entries(request.headers)) {
      if (typeof value === 'string' && (['accept', 'content-type'].includes(name) || /^(?:x-)?mcp-/.test(name))) headers.set(name, value)
    }
    const response = await mcp.fetch(new Request(origin + '/mcp', { method: 'POST', headers }), {
      parsedBody: request.body,
      authInfo: {
        token: request.headers.authorization.slice(7), clientId: request.access.tokenId, scopes: [],
        extra: { resourceUri: request.body?.method === 'resources/read' ? request.body.params?.uri : undefined },
      },
    })
    for (const [name, value] of response.headers) {
      if (['content-type', 'allow', 'retry-after'].includes(name) || /^(?:x-)?mcp-/.test(name)) reply.header(name, value)
    }
    reply.code(response.status)
    if (!response.body) return reply.send()
    return reply.send(Buffer.from(await response.arrayBuffer()))
  })
  for (const operation of publicDeckOperations) {
    const batch = Boolean(operation.body)
    const readInput = (request) => {
      const options = outputSchema.safeParse(request.query)
      const codes = batch ? batchSchema.safeParse(request.body)
        : { success: deckCode.test(request.params.code), data: { codes: [request.params.code] } }
      return options.success && codes.success ? { ...options.data, codes: codes.data.codes } : null
    }
    app.route({
      method: operation.method, url: operation.path.replace('{code}', ':code'),
      ...(operation.method === 'GET' ? { exposeHeadRoute: false } : {}),
      preHandler: authorize(operation.path, { readInput }),
      async handler(request, reply) {
        const input = readInput(request)
        if (!input) return error(reply, 400, 'INVALID_REQUEST', '請檢查牌組碼、牌組數量與輸出參數。format 支援 json、txt、card。')
        const format = input.format ?? 'json'
        async function getResult(code) {
          try {
            const deck = await reader.read(code, { includeDetails: format !== 'card' })
            if (deck === undefined) return { code, status: 404, error: { code: 'DECK_NOT_FOUND', message: '找不到牌組。' } }
            if (format === 'txt') return { code, status: 200, txt: deckText(deck, input) }
            return { code, status: 200, deck: format === 'card' ? deckCardList(deck) : deckResponse(deck) }
          } catch {
            request.log.error({ operation: operation.id }, 'WS public deck source unavailable')
            return { code, status: 503, error: { code: 'SERVICE_UNAVAILABLE', message: '牌組資料暫時無法使用。' } }
          }
        }
        if (batch) {
          const byCode = new Map()
          const uniqueCodes = [...new Set(input.codes)]
          for (let offset = 0; offset < uniqueCodes.length; offset += batchConcurrency) {
            const results = await Promise.all(uniqueCodes.slice(offset, offset + batchConcurrency).map(getResult))
            for (const result of results) byCode.set(result.code, result)
          }
          return input.codes.map((code) => byCode.get(code))
        }
        const [code] = input.codes
        const result = await getResult(code)
        if (result.error) return reply.code(result.status).send({ error: result.error })
        if (format === 'txt') return reply.type('text/plain; charset=utf-8').send(result.txt)
        return result.deck
      },
    })
  }

  app.setErrorHandler((failure, request, reply) => {
    if (failure.statusCode >= 400 && failure.statusCode < 500) {
      return error(reply, failure.statusCode, 'INVALID_REQUEST', '請檢查要求的格式。')
    }
    request.log.error('Request could not be processed')
    return error(reply, 503, 'SERVICE_UNAVAILABLE', '服務暫時無法使用。')
  })
  app.setNotFoundHandler((_request, reply) => error(reply, 404, 'NOT_FOUND', '找不到所要求的資源。'))

  if (serveWeb) {
    const root = new URL('../dist/', import.meta.url)
    const index = await readFile(new URL('index.html', root), 'utf8').catch(() => {
      throw new Error('請先執行 npm run build。')
    })
    const assetsPath = new URL('assets/', root)
    const assets = new Map()
    const assetTypes = { css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', png: 'image/png' }
    for (const name of await readdir(assetsPath)) {
      const extension = /^[a-zA-Z0-9_-]+\.(css|js|png)$/.exec(name)?.[1]
      if (!extension) continue
      assets.set(name, { type: assetTypes[extension], content: await readFile(new URL(name, assetsPath)) })
    }
    app.get('/assets/:name', async (request, reply) => {
      const asset = assets.get(request.params.name)
      if (!asset) return error(reply, 404, 'NOT_FOUND', '找不到所要求的資源。')
      return reply.type(asset.type).header('Cache-Control', 'public, max-age=31536000, immutable').send(asset.content)
    })
    for (const [path, type] of Object.entries(pwaFiles)) {
      const file = await readFile(new URL('.' + path, root))
      if (path === '/manifest.webmanifest') {
        const manifest = JSON.parse(file)
        app.get(path, async (request, reply) => {
          const lang = siteLocale(request, reply)
          return reply.type(type).send(JSON.stringify({ ...manifest, lang, description: translate(lang, manifest.description) }))
        })
      } else app.get(path, async (_request, reply) => reply.type(type).send(file))
    }
    for (const path of paths) {
      app.get(path, async (request, reply) => {
        const html = seo.page(index, path, siteLocale(request, reply))
        if (path === '/' || path === '/docs') reply.header('Link', discoveryLinks)
        if (path === '/apply' || path === recoveryPath || path === feedbackPath) reply.header('Content-Security-Policy', csp + "; worker-src 'self' blob:")
        if (firebaseOwner && Object.values(adminRoutes).includes(path)) {
          reply.header('Content-Security-Policy', adminCsp)
          reply.header('Referrer-Policy', 'strict-origin-when-cross-origin')
          reply.header('Cross-Origin-Opener-Policy', 'same-origin-allow-popups')
        }
        return reply.type('text/html; charset=utf-8').send(html)
      })
    }
  }
  return app
}
