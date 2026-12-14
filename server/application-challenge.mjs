import { createHmac, randomInt } from 'node:crypto'
import { createChallenge, verifySolution } from 'altcha-lib'
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2'

export function applicationChallenge(key, scope = 'application') {
  const secret = (purpose) => createHmac('sha256', key).update(purpose).digest('hex')
  const options = {
    deriveKey,
    hmacSignatureSecret: secret(scope + '-challenge'),
    hmacKeySignatureSecret: secret(scope + '-challenge-key'),
  }
  return {
    issue: () => createChallenge({
      ...options, algorithm: 'PBKDF2/SHA-256', cost: 6000, counter: randomInt(70, 151),
      expiresAt: new Date(Date.now() + 5 * 60_000),
    }),
    async verify(payload) {
      try {
        const { challenge, solution } = JSON.parse(Buffer.from(payload, 'base64').toString('utf8'))
        if (!Number.isSafeInteger(challenge?.parameters?.expiresAt) || challenge.parameters.cost !== 6000
            || challenge.parameters.algorithm !== 'PBKDF2/SHA-256'
            || !/^[a-f0-9]{64}$/.test(challenge.signature ?? '') || !/^[a-f0-9]{64}$/.test(solution?.derivedKey ?? '')) return null
        const result = await verifySolution({ ...options, challenge, solution })
        return result.verified ? challenge.signature : null
      } catch { return null }
    },
  }
}
