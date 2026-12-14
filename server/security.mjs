import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt as derive, scryptSync, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(derive)
const passwordParameters = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }

export const hash = (value) => createHash('sha256').update(value).digest('hex')
export const secret = () => randomBytes(32).toString('base64url')
export const tokenPattern = /^bn_(?:live|test)_[A-Za-z0-9_-]{43}$/
export const passwordHashPattern = /^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/

export function validTokenEncryptionKey(value) {
  return typeof value === 'string'
    && /^[A-Za-z0-9_-]{43}$/.test(value)
    && Buffer.from(value, 'base64url').toString('base64url') === value
}

export function tokenVault(value) {
  if (!validTokenEncryptionKey(value)) throw new Error('TOKEN_ENCRYPTION_KEY must be a 32-byte base64url key')
  const key = Buffer.from(value, 'base64url')
  const associatedData = (id) => Buffer.from(`bottleneko-token:v1:${id}`)
  return {
    keyId: hash(key),
    seal(id, plaintext) {
      const nonce = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 })
      cipher.setAAD(associatedData(id))
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
      return ['v1', nonce, cipher.getAuthTag(), ciphertext]
        .map((part) => Buffer.isBuffer(part) ? part.toString('base64url') : part).join('.')
    },
    open(id, envelope) {
      const [version, nonce, tag, ciphertext, extra] = envelope.split('.')
      if (version !== 'v1' || !nonce || !tag || !ciphertext || extra !== undefined) throw new Error('Invalid token envelope')
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(nonce, 'base64url'), { authTagLength: 16 })
      decipher.setAAD(associatedData(id))
      decipher.setAuthTag(Buffer.from(tag, 'base64url'))
      return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]).toString('utf8')
    },
  }
}

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  const key = scryptSync(password, salt, 64, passwordParameters)
  return `scrypt:${salt}:${key.toString('hex')}`
}

export async function verifyPassword(password, encoded) {
  const [, salt, expected] = encoded.split(':')
  const actual = await scrypt(password, salt, 64, passwordParameters)
  return timingSafeEqual(actual, Buffer.from(expected, 'hex'))
}

export function readCookie(header, name) {
  return header?.split(';').map((value) => value.trim()).find((value) => value.startsWith(`${name}=`))?.slice(name.length + 1)
}
