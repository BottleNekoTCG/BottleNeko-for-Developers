import Database from 'better-sqlite3'
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { dirname } from 'node:path'
import { mkdirSync } from 'node:fs'
import { hash, secret, tokenVault } from './security.mjs'
import { deckFormats, deckScopes } from './catalog.mjs'
import { applicationMailbox, applicationName, applicationWebsite } from '../shared/application-identity.mjs'
import { openAccountGrants } from './account-grants.mjs'

const MINUTE = 60_000
const DAY = 86_400_000
const APPLICATION_RETENTION = 90 * DAY
const RECOVERY_LINK_LIFETIME = 60 * MINUTE
const TAIPEI_OFFSET = 8 * 60 * MINUTE
const submissionMailRetry = [MINUTE, 5 * MINUTE, 15 * MINUTE, 60 * MINUTE]
const maxSubmissionMailAttempts = submissionMailRetry.length + 1
const tokenLookup = 'SELECT * FROM tokens WHERE id = ?'
export const recoveryVerificationContext = 'token-recovery'

function yearAfter(timestamp) {
  const taipei = new Date(timestamp + TAIPEI_OFFSET)
  const date = taipei.getUTCDate()
  taipei.setUTCFullYear(taipei.getUTCFullYear() + 1)
  if (taipei.getUTCDate() !== date) taipei.setUTCDate(0)
  return taipei.getTime() - TAIPEI_OFFSET
}

export function openStore(filename, { mode, retentionDays, tokenEncryptionKey, clock = Date.now }) {
  const vault = tokenVault(tokenEncryptionKey)
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true, mode: 0o700 })
  const db = new Database(filename)
  db.pragma('foreign_keys = ON')
  db.pragma('journal_mode = WAL')
  db.pragma('busy_timeout = 5000')
  db.pragma('secure_delete = ON')
  db.function('application_mailbox', { deterministic: true }, applicationMailbox)
  db.function('application_name', { deterministic: true }, applicationName)
  db.function('application_website', { deterministic: true }, applicationWebsite)
  db.exec(`
    CREATE TABLE IF NOT EXISTS tokens (
      id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, prefix TEXT NOT NULL,
      label TEXT NOT NULL, partner TEXT NOT NULL, contact TEXT NOT NULL, purpose TEXT NOT NULL,
      scopes TEXT NOT NULL, minute_limit INTEGER NOT NULL, day_limit INTEGER NOT NULL,
      created_at INTEGER NOT NULL, expires_at INTEGER, paused_at INTEGER, revoked_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS token_secrets (
      token_id TEXT PRIMARY KEY REFERENCES tokens (id), envelope TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS token_vault (
      id INTEGER PRIMARY KEY CHECK (id = 1), key_id TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS counters (
      token_id TEXT NOT NULL REFERENCES tokens (id),
      window_ms INTEGER NOT NULL, start_at INTEGER NOT NULL, count INTEGER NOT NULL,
      PRIMARY KEY (token_id, window_ms, start_at)
    );
    CREATE TABLE IF NOT EXISTS usage (
      id TEXT PRIMARY KEY, token_id TEXT NOT NULL REFERENCES tokens (id), at INTEGER NOT NULL,
      method TEXT NOT NULL, route TEXT NOT NULL, status INTEGER, duration_ms INTEGER, charged INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS usage_by_token_time ON usage (token_id, at DESC);
    CREATE INDEX IF NOT EXISTS usage_by_time ON usage (at DESC);
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY, token_id TEXT NOT NULL REFERENCES tokens (id), event TEXT NOT NULL, at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS audit_by_token ON audit (token_id, id DESC);
    CREATE TABLE IF NOT EXISTS sessions (
      session_hash TEXT PRIMARY KEY, credential_hash TEXT NOT NULL, expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS login_attempts (
      identity TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS developer_feedback (
      id TEXT PRIMARY KEY, challenge TEXT UNIQUE NOT NULL, type TEXT NOT NULL,
      title TEXT NOT NULL, description TEXT NOT NULL, api_version TEXT NOT NULL,
      created_at INTEGER NOT NULL, available_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      lease TEXT, issue_number INTEGER UNIQUE
    );
    CREATE INDEX IF NOT EXISTS developer_feedback_due ON developer_feedback (available_at, created_at)
      WHERE issue_number IS NULL;
    CREATE TABLE IF NOT EXISTS partner_applications (
      id TEXT PRIMARY KEY, invitation_hash TEXT UNIQUE NOT NULL,
      invited_partner TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('invited', 'pending', 'approved', 'rejected', 'revoked')),
      submission TEXT, submitted_at INTEGER, decided_at INTEGER,
      issued_token_id TEXT UNIQUE REFERENCES tokens (id)
    );
    CREATE TABLE IF NOT EXISTS application_delivery (
      application_id TEXT PRIMARY KEY REFERENCES partner_applications (id),
      claim_hash TEXT UNIQUE, claim_envelope TEXT, expires_at INTEGER,
      sending_at INTEGER, sent_at INTEGER, failed_at INTEGER, claimed_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS application_token_recovery (
      id TEXT PRIMARY KEY, application_id TEXT NOT NULL UNIQUE REFERENCES partner_applications (id) ON DELETE CASCADE,
      token_id TEXT NOT NULL REFERENCES tokens (id) ON DELETE CASCADE,
      requested_at INTEGER NOT NULL, available_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, lease TEXT, sent_at INTEGER,
      claim_hash TEXT, claim_envelope TEXT, expires_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS application_mail_credentials (
      id INTEGER PRIMARY KEY CHECK (id = 1), envelope TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS application_verification (
      id TEXT PRIMARY KEY, challenge TEXT UNIQUE NOT NULL, email TEXT NOT NULL, invitation_hash TEXT,
      code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, sent_at INTEGER,
      attempts INTEGER NOT NULL DEFAULT 0, used_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS application_verified_email (
      application_id TEXT PRIMARY KEY REFERENCES partner_applications (id), verified_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS application_legal_acceptance (
      application_id TEXT PRIMARY KEY REFERENCES partner_applications (id) ON DELETE CASCADE,
      version TEXT NOT NULL, accepted_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS application_submission_mail (
      application_id TEXT NOT NULL REFERENCES partner_applications (id) ON DELETE CASCADE,
      audience TEXT NOT NULL CHECK (audience IN ('applicant', 'owner')),
      available_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      lease TEXT, sent_at INTEGER,
      PRIMARY KEY (application_id, audience)
    );
    CREATE INDEX IF NOT EXISTS submission_mail_due ON application_submission_mail (available_at)
      WHERE sent_at IS NULL;
    CREATE TABLE IF NOT EXISTS application_tokens (
      token_id TEXT PRIMARY KEY REFERENCES tokens (id),
      application_id TEXT NOT NULL REFERENCES partner_applications (id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS application_tokens_by_application ON application_tokens (application_id);
    CREATE TABLE IF NOT EXISTS application_commercial_approval (
      application_id TEXT PRIMARY KEY REFERENCES partner_applications (id) ON DELETE CASCADE,
      details TEXT NOT NULL
    );
  `)

  db.prepare('INSERT OR IGNORE INTO token_vault (id, key_id) VALUES (1, ?)').run(vault.keyId)
  if (db.prepare('SELECT key_id FROM token_vault WHERE id = 1').get().key_id !== vault.keyId) {
    db.close()
    throw new Error('TOKEN_ENCRYPTION_KEY does not match the token vault')
  }
  db.transaction(() => {
    if (!db.pragma('table_info(tokens)').some(({ name }) => name === 'commercial')) {
      db.exec('ALTER TABLE tokens ADD COLUMN commercial INTEGER NOT NULL DEFAULT 0')
    }
    if (!db.pragma('table_info(tokens)').some(({ name }) => name === 'oauth_redirect_uri')) {
      db.exec('ALTER TABLE tokens ADD COLUMN oauth_redirect_uri TEXT; ALTER TABLE tokens ADD COLUMN oauth_client_id TEXT')
    }
    if (!db.pragma('table_info(tokens)').some(({ name }) => name === 'oauth_popup_origin')) {
      db.exec('ALTER TABLE tokens ADD COLUMN oauth_popup_origin TEXT; ALTER TABLE tokens ADD COLUMN oauth_popup_client_id TEXT')
    }
    if (!db.pragma('table_info(tokens)').some(({ name }) => name === 'oauth_popup_locked')) {
      db.exec('ALTER TABLE tokens ADD COLUMN oauth_popup_locked INTEGER NOT NULL DEFAULT 0')
    }
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS tokens_active_popup_client ON tokens (oauth_popup_client_id) WHERE revoked_at IS NULL')
    db.exec('CREATE INDEX IF NOT EXISTS tokens_popup_origin ON tokens (oauth_popup_origin) WHERE revoked_at IS NULL')
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS tokens_active_oauth_client ON tokens (oauth_client_id) WHERE revoked_at IS NULL')
    db.exec(`INSERT OR IGNORE INTO application_tokens (token_id, application_id)
      SELECT issued_token_id, id FROM partner_applications WHERE issued_token_id IS NOT NULL`)
    if (!db.pragma('table_info(application_token_recovery)').some(({ name }) => name === 'claim_hash')) {
      db.exec(`ALTER TABLE application_token_recovery ADD COLUMN claim_hash TEXT;
        ALTER TABLE application_token_recovery ADD COLUMN claim_envelope TEXT;
        ALTER TABLE application_token_recovery ADD COLUMN expires_at INTEGER;`)
    }
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS application_recovery_claim_hash ON application_token_recovery (claim_hash)')
  }).immediate()

  const statements = {
    getToken: db.prepare(tokenLookup),
    findHash: db.prepare('SELECT * FROM tokens WHERE token_hash = ?'),
    findPopupClient: db.prepare('SELECT * FROM tokens WHERE oauth_popup_client_id = ? AND revoked_at IS NULL'),
    findOAuthClient: db.prepare('SELECT * FROM tokens WHERE oauth_client_id = ? AND revoked_at IS NULL'),
    list: db.prepare(`SELECT t.*, MAX(u.at) AS last_used, COALESCE(c.count, 0) AS used_today,
      json_extract(a.submission, '$.service') AS application_name FROM tokens t
      LEFT JOIN application_tokens link ON link.token_id = t.id
      LEFT JOIN partner_applications a ON a.id = link.application_id
      LEFT JOIN usage u ON u.token_id = t.id AND u.at >= @today
      LEFT JOIN counters c ON c.token_id = t.id AND c.window_ms = @day AND c.start_at = @today
      GROUP BY t.id ORDER BY t.created_at DESC, t.id`),
    getLastUsage: db.prepare('SELECT MAX(at) AS last_used FROM usage WHERE token_id = ?'),
    getCount: db.prepare('SELECT count FROM counters WHERE token_id = ? AND window_ms = ? AND start_at = ?'),
    count: db.prepare(`INSERT INTO counters VALUES (?, ?, ?, ?)
      ON CONFLICT (token_id, window_ms, start_at) DO UPDATE SET count = count + excluded.count`),
    addToken: db.prepare(`INSERT INTO tokens
      (id, token_hash, prefix, label, partner, contact, purpose, scopes, minute_limit, day_limit, created_at, expires_at, commercial, oauth_redirect_uri, oauth_client_id, oauth_popup_origin, oauth_popup_client_id, oauth_popup_locked)
      VALUES (@id, @token_hash, @prefix, @label, @partner, @contact, @purpose, @scopes, @minute_limit, @day_limit, @created_at, @expires_at, @commercial, @oauth_redirect_uri, @oauth_client_id, @oauth_popup_origin, @oauth_popup_client_id, @oauth_popup_locked)`),
    addTokenSecret: db.prepare('INSERT INTO token_secrets (token_id, envelope) VALUES (?, ?)'),
    hasTokenSecret: db.prepare('SELECT 1 FROM token_secrets WHERE token_id = ?'),
    getTokenSecret: db.prepare('SELECT envelope FROM token_secrets WHERE token_id = ?'),
    // Never rename application-issued tokens, including legacy tokens with a different label.
    editToken: db.prepare(`UPDATE tokens SET
      label=CASE WHEN EXISTS (SELECT 1 FROM application_tokens WHERE token_id=@id) THEN label ELSE @label END,
      partner=@partner, contact=@contact, purpose=@purpose,
      minute_limit=@minute_limit, day_limit=@day_limit, expires_at=@expires_at, oauth_redirect_uri=@oauth_redirect_uri,
      oauth_client_id=@oauth_client_id, oauth_popup_origin=@oauth_popup_origin, oauth_popup_client_id=@oauth_popup_client_id,
      oauth_popup_locked=@oauth_popup_locked WHERE id=@id`),
    registerSdk: db.prepare('UPDATE tokens SET oauth_popup_origin = ?, oauth_popup_client_id = ? WHERE id = ?'),
    pause: db.prepare('UPDATE tokens SET paused_at = ? WHERE id = ?'),
    revoke: db.prepare('UPDATE tokens SET revoked_at = ? WHERE id = ?'),
    audit: db.prepare('INSERT INTO audit (token_id, event, at) VALUES (?, ?, ?)'),
    readAudit: db.prepare('SELECT event, at FROM audit WHERE token_id = ? ORDER BY id DESC LIMIT 40'),
    openEvent: db.prepare('INSERT INTO usage (id, token_id, at, method, route, charged) VALUES (?, ?, ?, ?, ?, ?)'),
    closeEvent: db.prepare('UPDATE usage SET status = ?, duration_ms = ? WHERE id = ?'),
    saveSession: db.prepare('INSERT INTO sessions VALUES (?, ?, ?)'),
    readSession: db.prepare('SELECT expires_at FROM sessions WHERE session_hash = ? AND credential_hash = ? AND expires_at > ?'),
    extendSession: db.prepare(`UPDATE sessions SET expires_at = @expiresAt
      WHERE session_hash = @sessionHash AND credential_hash = @credential
        AND expires_at = @previousExpiry AND expires_at > @now`),
    deleteSession: db.prepare('DELETE FROM sessions WHERE session_hash = ?'),
    getLogin: db.prepare('SELECT * FROM login_attempts WHERE identity = ?'),
    setLogin: db.prepare(`INSERT INTO login_attempts VALUES (?, ?, 1)
      ON CONFLICT (identity) DO UPDATE SET count = CASE WHEN window_start = excluded.window_start THEN count + 1 ELSE 1 END,
      window_start = excluded.window_start`),
    clearLogin: db.prepare('DELETE FROM login_attempts WHERE identity = ?'),
    addInvitation: db.prepare(`INSERT INTO partner_applications
      (id, invitation_hash, invited_partner, created_at, expires_at, status)
      VALUES (?, ?, ?, ?, ?, 'invited')`),
    findInvitation: db.prepare(`SELECT invited_partner, expires_at, status, submitted_at FROM partner_applications
      WHERE invitation_hash = ?`),
    listApplications: db.prepare(`SELECT a.id, a.invited_partner, a.created_at, a.expires_at,
      a.status, a.submission, a.submitted_at, a.decided_at, t.prefix AS token_prefix,
      a.invitation_hash LIKE 'public:%' AS is_public, d.application_id AS delivery_id,
      d.sent_at AS email_sent_at, d.sending_at, d.failed_at, d.claimed_at, d.expires_at AS claim_expires_at,
      v.verified_at AS email_verified_at, l.version AS legal_version, l.accepted_at AS legal_accepted_at,
      t.commercial AS commercial, t.id AS issued_token_id, t.expires_at AS token_expires_at,
      t.paused_at AS token_paused_at, t.revoked_at AS token_revoked_at
      FROM partner_applications a LEFT JOIN tokens t ON t.id = a.issued_token_id
      LEFT JOIN application_delivery d ON d.application_id = a.id
      LEFT JOIN application_verified_email v ON v.application_id = a.id
      LEFT JOIN application_legal_acceptance l ON l.application_id = a.id
      ORDER BY CASE a.status WHEN 'pending' THEN 0 ELSE 1 END, a.created_at DESC, a.id`),
    matchingApplication: db.prepare(`SELECT a.status FROM partner_applications a
      JOIN application_verified_email v ON v.application_id = a.id
      LEFT JOIN tokens t ON t.id = a.issued_token_id
      WHERE a.id != @ignoreId AND (
        (@includePending = 1 AND a.status = 'pending' AND a.submitted_at > @cutoff)
        OR (a.status = 'approved' AND t.id IS NOT NULL AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > @now))
      ) AND application_mailbox(json_extract(a.submission, '$.contact_email')) = @mailbox
      AND (application_name(json_extract(a.submission, '$.service')) = @service
        OR (@website != '' AND application_website(json_extract(a.submission, '$.website')) = @website))
      ORDER BY a.status LIMIT 1`),
    addPublicApplication: db.prepare(`INSERT INTO partner_applications
      (id, invitation_hash, invited_partner, created_at, expires_at, status, submission, submitted_at)
      VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`),
    submitApplication: db.prepare(`UPDATE partner_applications SET submission = ?, submitted_at = ?, status = 'pending'
      WHERE invitation_hash = ? AND status = 'invited' AND expires_at > ? RETURNING id`),
    addVerification: db.prepare(`INSERT OR IGNORE INTO application_verification
      (id, challenge, email, invitation_hash, code_hash, expires_at) VALUES (?, ?, ?, ?, ?, ?)`),
    markVerificationSent: db.prepare('UPDATE application_verification SET sent_at = ? WHERE id = ?'),
    readVerification: db.prepare('SELECT * FROM application_verification WHERE id = ?'),
    countVerificationAttempt: db.prepare('UPDATE application_verification SET attempts = attempts + 1 WHERE id = ?'),
    consumeVerification: db.prepare('UPDATE application_verification SET used_at = ? WHERE id = ?'),
    markEmailVerified: db.prepare('INSERT INTO application_verified_email VALUES (?, ?)'),
    acceptLegal: db.prepare('INSERT INTO application_legal_acceptance VALUES (?, ?, ?)'),
    queueSubmissionMail: db.prepare(`INSERT INTO application_submission_mail (application_id, audience, available_at)
      VALUES (?, 'applicant', ?), (?, 'owner', ?)`),
    addFeedback: db.prepare(`INSERT INTO developer_feedback
      (id, challenge, type, title, description, api_version, created_at, available_at)
      VALUES (@id, @challenge, @type, @title, @description, @version, @now, @now)
      ON CONFLICT DO NOTHING`),
    feedbackReceipt: db.prepare('SELECT challenge, issue_number FROM developer_feedback WHERE id = ?'),
    claimFeedback: db.prepare(`UPDATE developer_feedback
      SET lease = @lease, attempts = attempts + 1, available_at = @retryAt
      WHERE id = (SELECT id FROM developer_feedback WHERE issue_number IS NULL AND available_at <= @now
        ORDER BY available_at, created_at LIMIT 1)
      RETURNING id, type, title, description, api_version, created_at, attempts, lease`),
    completeFeedback: db.prepare(`UPDATE developer_feedback SET issue_number = @number, lease = NULL
      WHERE id = @id AND lease = @lease AND issue_number IS NULL`),
    retryFeedback: db.prepare(`UPDATE developer_feedback SET available_at = @retryAt, lease = NULL
      WHERE id = @id AND lease = @lease AND issue_number IS NULL`),
    pendingFeedback: db.prepare('SELECT count(*) AS total FROM developer_feedback WHERE issue_number IS NULL'),
    dueSubmissionMail: db.prepare(`SELECT m.application_id AS id, m.audience, m.attempts,
      a.submission, a.submitted_at, l.version
      FROM application_submission_mail m JOIN partner_applications a ON a.id = m.application_id
      JOIN application_legal_acceptance l ON l.application_id = a.id
      WHERE m.sent_at IS NULL AND m.attempts < ? AND m.available_at <= ?
      ORDER BY m.available_at, m.application_id, m.audience LIMIT 1`),
    leaseSubmissionMail: db.prepare(`UPDATE application_submission_mail
      SET lease = ?, available_at = ?, attempts = attempts + 1 WHERE application_id = ? AND audience = ?`),
    finishSubmissionMail: db.prepare(`UPDATE application_submission_mail SET lease = NULL, sent_at = ?, available_at = ?
      WHERE application_id = ? AND audience = ? AND lease = ?`),
    submissionMailStatuses: db.prepare('SELECT application_id, audience, available_at, attempts, lease, sent_at FROM application_submission_mail'),
    findPending: db.prepare(`SELECT a.submission, l.version FROM partner_applications a
      LEFT JOIN application_legal_acceptance l ON l.application_id = a.id
      WHERE a.id = ? AND a.status = 'pending' AND a.submitted_at > ?`),
    approveApplication: db.prepare(`UPDATE partner_applications SET status = 'approved', issued_token_id = ?, decided_at = ?
      WHERE id = ? AND status = 'pending'`),
    closeApplication: db.prepare(`UPDATE partner_applications SET status = ?, decided_at = ?
      WHERE id = ? AND status = 'pending' AND submitted_at > ?`),
    revokeInvitation: db.prepare(`UPDATE partner_applications SET status = 'revoked', decided_at = ?
      WHERE id = ? AND status = 'invited' AND expires_at > ?`),
    queueApproval: db.prepare('INSERT INTO application_delivery (application_id) VALUES (?)'),
    delivery: db.prepare(`SELECT d.*, a.submission, a.issued_token_id, c.details AS commercial_approval,
      EXISTS(SELECT 1 FROM audit WHERE token_id = a.issued_token_id AND event = 'application_token_reissued') AS reissued
      FROM application_delivery d
      JOIN partner_applications a ON a.id = d.application_id
      LEFT JOIN application_commercial_approval c ON c.application_id = a.id WHERE d.application_id = ?`),
    saveCommercialApproval: db.prepare('INSERT INTO application_commercial_approval VALUES (?, ?)'),
    findRecoveryApplications: db.prepare(`SELECT a.id, t.id AS token_id, t.expires_at FROM partner_applications a
      JOIN application_verified_email v ON v.application_id = a.id
      JOIN application_delivery d ON d.application_id = a.id
      JOIN tokens t ON t.id = a.issued_token_id
      WHERE a.status = 'approved' AND t.revoked_at IS NULL AND t.paused_at IS NULL
        AND (t.expires_at IS NULL OR t.expires_at > @now)
        AND lower(json_extract(a.submission, '$.contact_email')) = @email
        AND application_name(json_extract(a.submission, '$.service')) = @service
      LIMIT 2`),
    discardStaleRecovery: db.prepare(`DELETE FROM application_token_recovery WHERE token_id = @tokenId
      AND (expires_at IS NULL OR expires_at <= @now OR (sent_at IS NULL AND attempts >= @attempts AND available_at <= @now))`),
    addRecovery: db.prepare(`INSERT INTO application_token_recovery
      (id, application_id, token_id, requested_at, available_at, claim_hash, claim_envelope, expires_at)
      VALUES (@id, @applicationId, @tokenId, @now, @now, @claimHash, @claimEnvelope, @expiresAt)
      ON CONFLICT(application_id) DO NOTHING`),
    endTokenRecovery: db.prepare('DELETE FROM application_token_recovery WHERE token_id = ?'),
    dueRecoveryMail: db.prepare(`SELECT r.id, r.attempts, r.claim_envelope,
      MIN(r.expires_at, COALESCE(t.expires_at, r.expires_at)) AS expires_at,
      json_extract(a.submission, '$.contact_email') AS recipient,
      json_extract(a.submission, '$.service') AS service
      FROM application_token_recovery r
      JOIN partner_applications a ON a.id = r.application_id AND a.issued_token_id = r.token_id
      JOIN tokens t ON t.id = r.token_id
      WHERE r.sent_at IS NULL AND r.attempts < @attempts AND r.available_at <= @now
        AND r.expires_at > @now AND t.revoked_at IS NULL AND t.paused_at IS NULL
        AND (t.expires_at IS NULL OR t.expires_at > @now)
      ORDER BY r.available_at LIMIT 1`),
    leaseRecoveryMail: db.prepare(`UPDATE application_token_recovery SET lease = ?, available_at = ?, attempts = attempts + 1 WHERE id = ?`),
    finishRecoveryMail: db.prepare(`UPDATE application_token_recovery SET lease = NULL, sent_at = ?, available_at = ?
      WHERE id = ? AND lease = ?`),
    claimRecovery: db.prepare(`SELECT r.application_id, r.token_id, r.sent_at,
      json_extract(a.submission, '$.service') AS service FROM application_token_recovery r
      JOIN partner_applications a ON a.id = r.application_id AND a.issued_token_id = r.token_id
      WHERE r.claim_hash = ? AND r.expires_at > ? AND a.status = 'approved'`),
    finishRecoveryClaim: db.prepare(`UPDATE application_delivery SET claim_hash = NULL, claim_envelope = NULL,
      expires_at = NULL, sending_at = NULL, sent_at = ?, failed_at = NULL, claimed_at = ? WHERE application_id = ?`),
    recoverableApplicationToken: db.prepare(`SELECT t.* FROM partner_applications a
      JOIN application_verified_email v ON v.application_id = a.id
      JOIN application_delivery d ON d.application_id = a.id
      JOIN tokens t ON t.id = a.issued_token_id
      WHERE a.id = ? AND t.id = ? AND a.status = 'approved' AND d.claimed_at IS NOT NULL
        AND (d.sending_at IS NULL OR d.sending_at <= ?)`),
    carryCurrentQuota: db.prepare(`INSERT INTO counters (token_id, window_ms, start_at, count)
      SELECT @replacement, window_ms, start_at, count FROM counters WHERE token_id = @previous
      AND ((window_ms = @minute AND start_at = @minuteStart) OR (window_ms = @day AND start_at = @dayStart))`),
    linkToken: db.prepare('INSERT INTO application_tokens (token_id, application_id) VALUES (?, ?)'),
    replaceApplicationToken: db.prepare('UPDATE partner_applications SET issued_token_id = ? WHERE issued_token_id = ? RETURNING id'),
    cancelUnclaimedLink: db.prepare(`UPDATE application_delivery SET claim_hash = NULL, claim_envelope = NULL,
      expires_at = NULL, sending_at = NULL, sent_at = NULL, failed_at = NULL WHERE application_id = ? AND claimed_at IS NULL`),
    expiredApplications: db.prepare(`SELECT id FROM partner_applications WHERE
      (status = 'pending' AND submitted_at <= @cutoff)
      OR (status IN ('rejected', 'revoked') AND submitted_at IS NOT NULL AND decided_at <= @cutoff)`),
    endedApplications: db.prepare(`SELECT a.id, COALESCE(MIN(t.expires_at, t.revoked_at), t.expires_at, t.revoked_at) AS ended_at
      FROM partner_applications a JOIN tokens t ON t.id = a.issued_token_id
      WHERE a.status = 'approved' AND (t.expires_at <= ? OR t.revoked_at <= ?)`),
    applicationTokenIds: db.prepare('SELECT token_id FROM application_tokens WHERE application_id = ?'),
    deleteApplicationDelivery: db.prepare('DELETE FROM application_delivery WHERE application_id = ?'),
    deleteApplicationVerification: db.prepare('DELETE FROM application_verified_email WHERE application_id = ?'),
    deleteApplication: db.prepare('DELETE FROM partner_applications WHERE id = ?'),
    deleteTokenData: ['usage', 'counters', 'audit', 'token_secrets'].map((table) => db.prepare('DELETE FROM ' + table + ' WHERE token_id = ?')),
    deleteToken: db.prepare('DELETE FROM tokens WHERE id = ?'),
    startDelivery: db.prepare(`UPDATE application_delivery SET claim_hash = ?, claim_envelope = ?, expires_at = ?,
      sending_at = ?, sent_at = NULL, failed_at = NULL WHERE application_id = ?`),
    finishDelivery: db.prepare(`UPDATE application_delivery SET sending_at = NULL, sent_at = ?, failed_at = ?
      WHERE application_id = ? AND sending_at = ?`),
    claimDelivery: db.prepare(`SELECT d.application_id, a.issued_token_id,
      json_extract(a.submission, '$.service') AS service FROM application_delivery d
      JOIN partner_applications a ON a.id = d.application_id
      WHERE d.claim_hash = ? AND d.claimed_at IS NULL AND d.expires_at > ? AND a.status = 'approved'`),
    finishClaim: db.prepare(`UPDATE application_delivery SET claimed_at = ?, claim_hash = NULL, claim_envelope = NULL
      WHERE application_id = ?`),
    mailPassword: db.prepare('SELECT envelope FROM application_mail_credentials WHERE id = 1'),
    setMailPassword: db.prepare(`INSERT INTO application_mail_credentials VALUES (1, ?)
      ON CONFLICT (id) DO UPDATE SET envelope = excluded.envelope`),
  }

  function status(row, now = clock()) {
    if (row.revoked_at !== null) return 'revoked'
    if (row.expires_at !== null && row.expires_at <= now) return 'expired'
    if (row.paused_at !== null) return 'paused'
    return 'active'
  }

  const accounts = openAccountGrants(db, {
    clock, mode, activeToken: (row, now) => status(row, now) === 'active',
    tokenByHash: (id) => statements.findHash.get(id), tokenById: (id) => statements.getToken.get(id),
    tokenByPopupId: (id) => statements.findPopupClient.get(id),
    tokenByClientId: (id) => statements.findOAuthClient.get(id),
  })

  function present(row) {
    const { token_hash: _tokenHash, scopes: _storedScopes, ...result } = row
    const tokenStatus = status(row)
    return {
      ...result,
      scopes: tokenStatus === 'active' ? deckScopes : [],
      can_reveal: Boolean(statements.hasTokenSecret.get(row.id)),
      status: tokenStatus,
      last_used: row.last_used ?? statements.getLastUsage.get(row.id).last_used,
      used_today: row.used_today ?? count(row.id, DAY, windowStart(DAY, clock())),
    }
  }

  function windowStart(window, now) {
    return Math.floor(now / window) * window
  }

  function count(id, window, start) {
    return statements.getCount.get(id, window, start)?.count ?? 0
  }

  function quotaSnapshot(row, now) {
    function window(duration, limit) {
      const start = windowStart(duration, now)
      const used = count(row.id, duration, start)
      return { limit, used, remaining: Math.max(0, limit - used), resetsAt: new Date(start + duration).toISOString() }
    }
    return {
      token: {
        label: row.label, prefix: row.prefix, status: 'active', scopes: deckScopes,
        expiresAt: row.expires_at === null ? null : new Date(row.expires_at).toISOString(),
      },
      limits: { perMinute: window(MINUTE, row.minute_limit), perDay: window(DAY, row.day_limit) },
      checkedAt: new Date(now).toISOString(),
    }
  }

  function createToken(values) {
    const plaintext = `bn_${mode}_${secret()}`
    const row = {
      ...values,
      commercial: Number(Boolean(values.commercial)),
      oauth_popup_origin: values.oauth_popup_origin ?? null,
      oauth_popup_locked: values.oauth_popup_locked ?? 0,
      oauth_popup_client_id: values.oauth_popup_client_id ?? (values.oauth_popup_origin ? randomUUID() : null),
      oauth_redirect_uri: values.oauth_redirect_uri ?? null,
      oauth_client_id: values.oauth_client_id ?? (values.oauth_redirect_uri ? randomUUID() : null),
      id: randomUUID(),
      token_hash: hash(plaintext),
      prefix: plaintext.slice(0, 16),
      created_at: clock(),
      scopes: JSON.stringify(deckScopes),
    }
    statements.addToken.run(row)
    statements.addTokenSecret.run(row.id, vault.seal(row.id, plaintext))
    statements.audit.run(row.id, 'created', clock())
    return { token: present(statements.getToken.get(row.id)), plaintext }
  }

  const create = db.transaction(createToken)

  const revealToken = db.transaction((id) => {
    const saved = statements.getTokenSecret.get(id)
    if (!saved) return null
    const plaintext = vault.open(id, saved.envelope)
    statements.audit.run(id, 'token_revealed', clock())
    return plaintext
  })

  function matchingApplication(submission, now, { includePending = false, ignoreId = '' } = {}) {
    return statements.matchingApplication.get({
      now, cutoff: now - APPLICATION_RETENTION, includePending: Number(includePending), ignoreId,
      mailbox: applicationMailbox(submission.contact_email),
      service: applicationName(submission.service),
      website: applicationWebsite(submission.website),
    })?.status
  }

  const approveApplication = db.transaction((id, values) => {
    const now = clock()
    const pending = statements.findPending.get(id, now - APPLICATION_RETENTION)
    if (!pending) return null
    const submission = JSON.parse(pending.submission)
    if (matchingApplication(submission, now, { ignoreId: id })) return { alreadyIssued: true }
    const { service, website, partner, commercial, commercial_details } = submission
    if (commercial && (!pending.version || !commercial_details)) return { requiresAcceptance: true }
    if (commercial && !values.purpose) return { requiresPurpose: true }
    // Recovery matches the verified submission, even if an older admin tab sends a different label.
    const result = createToken({ ...values, commercial, label: service })
    statements.approveApplication.run(result.token.id, now, id)
    statements.linkToken.run(result.token.id, id)
    statements.audit.run(result.token.id, 'application_approved', now)
    if (commercial) {
      const { purpose, minute_limit, day_limit, expires_at } = values
      statements.saveCommercialApproval.run(id, JSON.stringify({
        service, website, partner, purpose, minute_limit, day_limit, expires_at, formats: deckFormats,
      }))
    }
    statements.queueApproval.run(id)
    return result
  })

  function applicationStatus(row, now) {
    if (row.status === 'revoked' && row.submitted_at != null) return 'withdrawn'
    return row.status === 'invited' && row.expires_at <= now ? 'expired' : row.status
  }

  function createInvitation(partner) {
    const now = clock()
    const expiresAt = now + 7 * DAY
    const plaintext = `bn_inv_${mode}_${secret()}`
    statements.addInvitation.run(randomUUID(), hash(plaintext), partner, now, expiresAt)
    return { plaintext, expiresAt }
  }

  function readInvitation(invitationHash) {
    const invitation = statements.findInvitation.get(invitationHash)
    if (!invitation) return null
    return { ...invitation, status: applicationStatus(invitation, clock()) }
  }

  function submitPublicApplication(submission, now) {
    const id = randomUUID()
    statements.addPublicApplication.run(id, 'public:' + id, submission.partner, now, now, JSON.stringify(submission), now)
    return id
  }

  const verificationHash = (id, code) => createHmac('sha256', tokenEncryptionKey).update(`application-otp:${id}:${code}`).digest('hex')
  function verifyApplicationEmail(id, code, invitationHash, email, now) {
    const row = statements.readVerification.get(id)
    if (!row || row.sent_at === null || row.used_at !== null || row.expires_at <= now || row.attempts >= 5
        || row.invitation_hash !== invitationHash || row.email !== email) return false
    if (!timingSafeEqual(Buffer.from(row.code_hash, 'hex'), Buffer.from(verificationHash(id, code), 'hex'))) {
      statements.countVerificationAttempt.run(id)
      return false
    }
    return true
  }

  const requestTokenRecovery = db.transaction(({ verificationId, verificationCode, email, service }) => {
    const now = clock()
    if (!verifyApplicationEmail(verificationId, verificationCode, recoveryVerificationContext, email, now)) return false
    statements.consumeVerification.run(now, verificationId)
    const matches = statements.findRecoveryApplications.all({ email, service: applicationName(service), now })
    if (matches.length === 1) {
      const [{ id: applicationId, token_id: tokenId, expires_at: tokenExpiry }] = matches
      statements.discardStaleRecovery.run({ tokenId, now, attempts: maxSubmissionMailAttempts })
      const id = randomUUID()
      const code = secret()
      if (statements.addRecovery.run({
        id, applicationId, tokenId, now, expiresAt: Math.min(now + RECOVERY_LINK_LIFETIME, tokenExpiry ?? Infinity),
        claimHash: hash(code), claimEnvelope: vault.seal('recovery:' + id, code),
      }).changes) {
        statements.audit.run(tokenId, 'application_recovery_requested', now)
      }
    }
    return true
  })

  const submitVerifiedApplication = db.transaction((id, code, invitationHash, submission, version) => {
    const now = clock()
    if (!verifyApplicationEmail(id, code, invitationHash, submission.contact_email, now)) return 'invalid'
    const existing = matchingApplication(submission, now, { includePending: true })
    if (existing) {
      statements.consumeVerification.run(now, id)
      return 'already_' + existing
    }
    const applicationId = invitationHash
      ? statements.submitApplication.get(JSON.stringify(submission), now, invitationHash, now)?.id
      : submitPublicApplication(submission, now)
    if (invitationHash && !applicationId) return 'closed'
    statements.consumeVerification.run(now, id)
    statements.markEmailVerified.run(applicationId, now)
    statements.acceptLegal.run(applicationId, version, now)
    statements.queueSubmissionMail.run(applicationId, now, applicationId, now)
    return 'pending'
  })

  function deliveryStatus(row, now) {
    if (row.claimed_at != null) return 'claimed'
    if (row.sending_at != null && now - row.sending_at < 2 * MINUTE) return 'sending'
    if ((row.claim_expires_at ?? row.expires_at) <= now && row.sent_at != null) return 'expired'
    if (row.sent_at != null) return 'sent'
    return row.failed_at != null ? 'failed' : 'queued'
  }

  const beginDelivery = db.transaction((id) => {
    const row = statements.delivery.get(id)
    const now = clock()
    if (!row) return { status: 'unavailable' }
    const current = deliveryStatus(row, now)
    if (['sending', 'sent', 'claimed'].includes(current)) return { status: current }
    const token = statements.getToken.get(row.issued_token_id)
    if (!token || status(token, now) !== 'active') return { status: 'unavailable' }
    const sameLink = row.claim_envelope && row.expires_at > now
    const code = sameLink ? vault.open('claim:' + id, row.claim_envelope) : secret()
    const expiresAt = sameLink ? row.expires_at : Math.min(now + 3 * DAY, token.expires_at ?? Infinity)
    if (expiresAt <= now) return { status: 'unavailable' }
    statements.startDelivery.run(hash(code), vault.seal('claim:' + id, code), expiresAt, now, id)
    const { contact_email, service } = JSON.parse(row.submission)
    return {
      status: 'ready', code, expiresAt, attempt: now, to: contact_email, service,
      reissued: Boolean(row.reissued),
      commercialApproval: row.commercial_approval ? JSON.parse(row.commercial_approval) : null,
    }
  })

  const claimApplication = db.transaction((code) => {
    const now = clock()
    const claimHash = hash(code)
    const recovery = statements.claimRecovery.get(claimHash, now)
    if (recovery) {
      const previous = statements.getToken.get(recovery.token_id)
      if (!previous || status(previous, now) !== 'active') return null
      const { token, plaintext } = rotateApplicationToken(previous, now)
      statements.finishRecoveryClaim.run(recovery.sent_at, now, recovery.application_id)
      statements.audit.run(token.id, 'application_token_self_reissued', now)
      statements.audit.run(token.id, 'application_token_claimed', now)
      return { token: plaintext, applicationName: recovery.service }
    }
    const row = statements.claimDelivery.get(claimHash, now)
    if (!row) return null
    const token = statements.getToken.get(row.issued_token_id)
    if (!token || status(token, now) !== 'active') return null
    const saved = statements.getTokenSecret.get(token.id)
    if (!saved) return null
    const value = vault.open(token.id, saved.envelope)
    statements.finishClaim.run(now, row.application_id)
    statements.audit.run(token.id, 'application_token_claimed', now)
    return { token: value, applicationName: row.service }
  })

  function listApplications() {
    const now = clock()
    const mailByApplication = new Map()
    for (const mail of statements.submissionMailStatuses.all()) {
      let states = mailByApplication.get(mail.application_id)
      if (!states) mailByApplication.set(mail.application_id, states = {})
      let status = 'queued'
      if (mail.sent_at !== null) status = 'sent'
      else if (mail.lease && mail.available_at > now) status = 'sending'
      else if (mail.attempts >= maxSubmissionMailAttempts) status = 'failed'
      else if (mail.attempts > 0) status = 'retrying'
      states[mail.audience] = { status, sent_at: mail.sent_at }
    }
    return statements.listApplications.all().map(({ delivery_id, sending_at, failed_at, claimed_at, token_expires_at, token_paused_at, token_revoked_at, ...row }) => ({
      ...row,
      status: applicationStatus(row, now),
      submission: row.submission ? JSON.parse(row.submission) : null,
      submission_mail: mailByApplication.get(row.id) ?? null,
      token_status: row.issued_token_id ? status({ expires_at: token_expires_at, paused_at: token_paused_at, revoked_at: token_revoked_at }, now) : null,
      delivery_status: delivery_id ? deliveryStatus({ ...row, sending_at, failed_at, claimed_at, sent_at: row.email_sent_at }, now) : null,
    }))
  }

  const claimSubmissionMail = db.transaction(() => {
    const now = clock()
    const row = statements.dueSubmissionMail.get(maxSubmissionMailAttempts, now)
    if (!row) return null
    const lease = randomUUID()
    statements.leaseSubmissionMail.run(lease, now + 2 * MINUTE, row.id, row.audience)
    return { ...row, lease, submission: JSON.parse(row.submission) }
  })

  const claimRecoveryMail = db.transaction(() => {
    const now = clock()
    const row = statements.dueRecoveryMail.get({ attempts: maxSubmissionMailAttempts, now })
    if (!row) return null
    const lease = randomUUID()
    statements.leaseRecoveryMail.run(lease, now + 2 * MINUTE, row.id)
    const { claim_envelope, expires_at, ...job } = row
    return { ...job, lease, code: vault.open('recovery:' + row.id, claim_envelope), expiresAt: expires_at }
  })

  // Serialize first registration with owner edits, token rotation and other tabs.
  const registerSdk = db.transaction((id, origin) => {
    const row = statements.getToken.get(id)
    const now = clock()
    if (!row || status(row, now) !== 'active') return { status: 401 }
    if (row.oauth_popup_locked) return { status: 403 }
    if (row.oauth_popup_origin) {
      if (row.oauth_popup_origin !== origin) return { status: 409 }
      return { status: 200, clientId: row.oauth_popup_client_id }
    }
    const clientId = randomUUID()
    statements.registerSdk.run(origin, clientId, id)
    statements.audit.run(id, 'sdk_registered', now)
    return { status: 200, clientId }
  })

  const edit = db.transaction((id, values) => {
    const row = statements.getToken.get(id)
    if (!row || row.revoked_at !== null) return null
    if (values.commercial && !row.commercial) return { requiresApplication: true }
    const redirect = values.oauth_redirect_uri === undefined ? row.oauth_redirect_uri : values.oauth_redirect_uri
    const popup = values.oauth_popup_origin === undefined ? row.oauth_popup_origin : values.oauth_popup_origin
    const clientId = row.oauth_client_id ?? (redirect ? randomUUID() : null)
    statements.editToken.run({ ...values, id, purpose: row.commercial ? row.purpose : values.purpose,
      // Clearing a registered site disables re-enrollment, including after rotation.
      oauth_popup_locked: popup ? 0 : Number(Boolean(row.oauth_popup_origin || row.oauth_popup_locked)),
      oauth_popup_origin: popup, oauth_popup_client_id: popup === row.oauth_popup_origin ? row.oauth_popup_client_id : (popup ? randomUUID() : null),
      oauth_redirect_uri: redirect, oauth_client_id: clientId })
    if (redirect !== row.oauth_redirect_uri || popup !== row.oauth_popup_origin) accounts.revokeApp(id)
    statements.audit.run(id, 'updated', clock())
    return present(statements.getToken.get(id))
  })

  function rotateToken(row, now) {
    statements.revoke.run(now, row.id)
    const replacement = createToken(row)
    accounts.revokeApp(row.id)
    statements.endTokenRecovery.run(row.id)
    statements.audit.run(row.id, 'rotated', now)
    statements.audit.run(replacement.token.id, 'rotation_replacement', now)
    const application = statements.replaceApplicationToken.get(replacement.token.id, row.id)
    if (application) {
      statements.linkToken.run(replacement.token.id, application.id)
      statements.cancelUnclaimedLink.run(application.id)
    }
    return replacement
  }

  function rotateApplicationToken(row, now) {
    const result = rotateToken(row, now)
    statements.carryCurrentQuota.run({
      replacement: result.token.id, previous: row.id, minute: MINUTE, day: DAY,
      minuteStart: windowStart(MINUTE, now), dayStart: windowStart(DAY, now),
    })
    return result
  }

  const recoverApplicationToken = db.transaction((id, tokenId) => {
    const now = clock()
    const row = statements.recoverableApplicationToken.get(id, tokenId, now - 2 * MINUTE)
    if (!row || status(row, now) !== 'active') return false
    const { token } = rotateApplicationToken(row, now)
    statements.deleteApplicationDelivery.run(id)
    statements.queueApproval.run(id)
    statements.audit.run(token.id, 'application_token_reissued', now)
    return true
  })

  const change = db.transaction((id, action) => {
    const row = statements.getToken.get(id)
    if (!row || row.revoked_at !== null) return null
    const now = clock()
    if (action === 'rotate') {
      if (status(row, now) !== 'active') return null
      return rotateToken(row, now)
    }
    if (action === 'revoke') {
      statements.revoke.run(now, id)
      statements.endTokenRecovery.run(id)
    }
    else statements.pause.run(action === 'pause' ? now : null, id)
    if (action !== 'resume') accounts.revokeApp(id)
    statements.audit.run(id, action === 'revoke' ? 'revoked' : action === 'pause' ? 'paused' : 'resumed', now)
    return { token: present(statements.getToken.get(id)) }
  })

  const authorize = db.transaction(({ tokenHash, accountHash, origin, requestId, method, route, charged, includeUsage }) => {
    const grant = accountHash && accounts.decks(accountHash, origin)
    const row = accountHash ? grant?.app : statements.findHash.get(tokenHash)
    if (!row) return { status: 401 }
    const now = clock()
    const startMinute = windowStart(MINUTE, now)
    const startDay = windowStart(DAY, now)
    let decision = { status: 200 }
    if (status(row, now) !== 'active') decision = { status: 401 }
    else if (charged) {
      const usedMinute = count(row.id, MINUTE, startMinute)
      const usedDay = count(row.id, DAY, startDay)
      const minuteWait = usedMinute + charged > row.minute_limit ? startMinute + MINUTE - now : 0
      const dayWait = usedDay + charged > row.day_limit ? startDay + DAY - now : 0
      if (minuteWait || dayWait) decision = { status: 429, retryAfter: Math.ceil(Math.max(minuteWait, dayWait) / 1000) }
      else {
        statements.count.run(row.id, MINUTE, startMinute, charged)
        statements.count.run(row.id, DAY, startDay, charged)
      }
      decision.remaining = Math.max(0, row.day_limit - usedDay - (decision.status === 200 ? charged : 0))
    }
    if (includeUsage && decision.status === 200) decision.usage = quotaSnapshot(row, now)
    statements.openEvent.run(requestId, row.id, now, method, route, decision.status === 200 ? charged : 0)
    return { ...decision, uid: grant?.uid, tracked: true, tokenId: row.id,
      label: row.label, minuteLimit: row.minute_limit, dayLimit: row.day_limit, expiresAt: row.expires_at,
      popupRegistration: row.oauth_popup_locked ? 'locked' : row.oauth_popup_origin ? 'active' : 'available',
      ...(row.oauth_popup_origin ? { oauthPopupClientId: row.oauth_popup_client_id, oauthPopupOrigin: row.oauth_popup_origin } : {}),
      ...(row.oauth_redirect_uri ? { oauthClientId: row.oauth_client_id, oauthRedirectUri: row.oauth_redirect_uri } : {}) }
  })

  const reserveLogin = db.transaction((identity, limit = 8, window = 15 * MINUTE) => {
    const now = clock()
    const start = windowStart(window, now)
    const row = statements.getLogin.get(identity)
    if (row?.window_start === start && row.count >= limit) return Math.ceil((start + window - now) / 1000)
    statements.setLogin.run(identity, start)
    return 0
  })

  const prune = db.transaction(() => {
    const now = clock()
    accounts.prune(now)
    db.prepare('DELETE FROM usage WHERE at < ?').run(now - retentionDays * DAY)
    db.prepare('DELETE FROM counters WHERE start_at < ?').run(windowStart(DAY, now) - DAY)
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now)
    db.prepare('DELETE FROM login_attempts WHERE window_start < ?').run(now - DAY)
    db.prepare('DELETE FROM application_verification WHERE expires_at < ?').run(now - DAY)
    db.prepare(`DELETE FROM application_token_recovery WHERE expires_at <= ?
      OR (expires_at IS NULL AND requested_at <= ?) OR token_id IN
      (SELECT id FROM tokens WHERE expires_at <= ?)`).run(now, now - RECOVERY_LINK_LIFETIME, now)
    db.prepare(`UPDATE application_delivery SET claim_hash = NULL, claim_envelope = NULL
      WHERE claim_hash IS NOT NULL AND expires_at <= ?`).run(now)
    const due = statements.expiredApplications.all({ cutoff: now - APPLICATION_RETENTION })
    const ended = statements.endedApplications.all(now, now).filter(({ ended_at }) => yearAfter(ended_at) <= now)
    for (const { id } of [...due, ...ended]) {
      const tokens = statements.applicationTokenIds.all(id)
      statements.deleteApplicationDelivery.run(id)
      statements.deleteApplicationVerification.run(id)
      statements.deleteApplication.run(id)
      for (const { token_id } of tokens) {
        for (const deleteData of statements.deleteTokenData) deleteData.run(token_id)
        statements.deleteToken.run(token_id)
      }
    }
  })

  function usage({ id, result, limit, before }) {
    const filters = []
    const args = []
    if (id) {
      filters.push('u.token_id = ?')
      args.push(id)
    }
    if (result === 'success') filters.push('u.status >= 200 AND u.status < 300')
    if (result === 'error') filters.push('u.status >= 400')
    if (result === 'limited') filters.push('u.status = 429')
    if (before) {
      filters.push('u.rowid < ?')
      args.push(before)
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : ''
    const rows = db.prepare(`SELECT u.*, u.rowid AS cursor, t.label, t.partner, t.prefix FROM usage u JOIN tokens t ON t.id = u.token_id
      ${where} ORDER BY u.rowid DESC LIMIT ?`).all(...args, limit + 1)
    const items = rows.slice(0, limit)
    return { logs: items, next: rows.length > limit ? items.at(-1).cursor : null }
  }

  function overview() {
    const today = windowStart(DAY, clock())
    const start = today - DAY * 6
    const tokens = statements.list.all({ day: DAY, today }).map(present)
    const activity = db.prepare(`SELECT CAST(at / ? AS INTEGER) * ? AS day, SUM(charged) AS total,
      SUM(CASE WHEN status = 429 THEN 1 ELSE 0 END) AS limited FROM usage WHERE at >= ? GROUP BY day`).all(DAY, DAY, start)
    const series = Array.from({ length: 7 }, (_, index) => {
      const day = start + index * DAY
      return activity.find((entry) => entry.day === day) ?? { day, total: 0, limited: 0 }
    })
    return { tokens, series, logs: usage({ limit: 8 }).logs, retentionDays }
  }

  return {
    close: () => db.close(),
    accounts,
    registerSdk: (id, origin) => registerSdk.immediate(id, origin),
    create: (values) => create.immediate(values),
    revealToken: (id) => revealToken.immediate(id),
    createInvitation,
    readInvitation,
    addFeedback(values) {
      statements.addFeedback.run({ ...values, now: clock() })
      const existing = statements.feedbackReceipt.get(values.id)
      return existing?.challenge === values.challenge ? existing : null
    },
    feedbackReceipt: (id) => statements.feedbackReceipt.get(id),
    claimFeedback() {
      const now = clock()
      return statements.claimFeedback.get({ lease: randomUUID(), now, retryAt: now + 10 * MINUTE })
    },
    completeFeedback: (completion) => statements.completeFeedback.run(completion).changes === 1,
    retryFeedback: (item) => statements.retryFeedback.run({ ...item, retryAt: clock() + MINUTE }),
    pendingFeedback: () => statements.pendingFeedback.get().total,
    startEmailVerification: ({ challenge, email, invitationHash, code }) => {
      const id = randomUUID()
      const expiresAt = clock() + 10 * MINUTE
      if (!statements.addVerification.run(id, challenge, email, invitationHash, verificationHash(id, code), expiresAt).changes) return null
      return { id, expiresAt }
    },
    markVerificationSent: (id) => statements.markVerificationSent.run(clock(), id),
    submitVerifiedApplication: (...args) => submitVerifiedApplication.immediate(...args),
    requestTokenRecovery: (values) => requestTokenRecovery.immediate(values),
    claimRecoveryMail: () => claimRecoveryMail.immediate(),
    finishRecoveryMail(job, sent) {
      const now = clock()
      const retryDelay = submissionMailRetry[job.attempts] ?? 0
      statements.finishRecoveryMail.run(sent ? now : null, now + (sent ? 0 : retryDelay), job.id, job.lease)
    },
    claimSubmissionMail: () => claimSubmissionMail.immediate(),
    finishSubmissionMail(job, sent) {
      const now = clock()
      const retryDelay = submissionMailRetry[job.attempts] ?? 0
      statements.finishSubmissionMail.run(sent ? now : null, now + (sent ? 0 : retryDelay), job.id, job.audience, job.lease)
    },
    listApplications,
    beginDelivery: (id) => beginDelivery.immediate(id),
    finishDelivery: (id, attempt, sent) => {
      const now = clock()
      statements.finishDelivery.run(sent ? now : null, sent ? null : now, id, attempt)
    },
    claimApplication: (code) => claimApplication.immediate(code),
    hasMailPassword: () => Boolean(statements.mailPassword.get()),
    readMailPassword: () => {
      const saved = statements.mailPassword.get()
      return saved ? vault.open('gmail:approval', saved.envelope) : null
    },
    setMailPassword: (password) => statements.setMailPassword.run(vault.seal('gmail:approval', password)),
    approveApplication: (id, values) => approveApplication.immediate(id, values),
    recoverApplicationToken: (id, tokenId) => recoverApplicationToken.immediate(id, tokenId),
    closeApplication: (id, state) => {
      const now = clock()
      return statements.closeApplication.run(state, now, id, now - APPLICATION_RETENTION).changes === 1
    },
    revokeInvitation: (id) => {
      const now = clock()
      return statements.revokeInvitation.run(now, id, now).changes === 1
    },
    edit: (id, values) => edit.immediate(id, values),
    change: (id, action) => change.immediate(id, action),
    authorize: (input) => authorize.immediate(input),
    finish: (id, statusCode, duration) => statements.closeEvent.run(statusCode, duration, id),
    audit: (id) => statements.readAudit.all(id),
    usage,
    overview,
    prune: () => prune.immediate(),
    reserveLogin: (...args) => reserveLogin.immediate(...args),
    clearLogin: (identity) => statements.clearLogin.run(identity),
    saveSession: (value, credential, expires) => statements.saveSession.run(hash(value), credential, expires),
    sessionExpiresAt: (value, credential) => statements.readSession.get(hash(value), credential, clock())?.expires_at,
    extendSession: (value, credential, previousExpiry, expiresAt) => statements.extendSession.run({
      sessionHash: hash(value), credential, previousExpiry, expiresAt, now: clock(),
    }).changes === 1,
    deleteSession: (value) => statements.deleteSession.run(hash(value)),
  }
}
