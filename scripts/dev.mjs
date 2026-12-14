import 'dotenv/config'
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { hashPassword, secret } from '../server/security.mjs'

function localVaultKey() {
  mkdirSync('data', { recursive: true, mode: 0o700 })
  const path = 'data/test-token-key'
  try { writeFileSync(path, secret(), { flag: 'wx', mode: 0o600 }) }
  catch (error) { if (error.code !== 'EEXIST') throw error }
  return readFileSync(path, 'utf8').trim()
}

const temporary = process.env.ADMIN_PASSWORD_HASH ? null : secret()
if (temporary) process.stdout.write(`本機測試管理密碼 ${temporary}\n`)
const origin = 'http://127.0.0.1:5173'
const backend = spawn(process.execPath, ['server/index.mjs'], {
  env: {
    ...process.env,
    ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH || hashPassword(temporary),
    TOKEN_ENCRYPTION_KEY: process.env.DEV_TOKEN_ENCRYPTION_KEY || localVaultKey(),
    PLATFORM_DATABASE: 'data/test.sqlite',
    BN_MODE: 'test',
    BN_API_ONLY: '1',
    APP_ORIGIN: origin,
    HOST: '127.0.0.1',
    PORT: '4174',
  },
  stdio: 'inherit',
})
const frontend = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--strictPort'], { stdio: 'inherit' })
let stopping = false
function stop(code = 0) {
  if (stopping) return
  stopping = true
  frontend.kill()
  backend.kill()
  process.exitCode = code
}
for (const processHandle of [frontend, backend]) {
  processHandle.once('exit', (code) => stop(code ?? 1))
  processHandle.once('error', (error) => {
    process.stderr.write(error.message + '\n')
    stop(1)
  })
}
process.once('SIGINT', () => stop())
process.once('SIGTERM', () => stop())
