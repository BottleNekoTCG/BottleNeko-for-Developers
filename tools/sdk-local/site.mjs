import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'dotenv'

export const client = 'http://localhost:4380'
export const mainSite = 'http://localhost:4381'
export const issuer = 'http://localhost:4174'
const repo = fileURLToPath(new URL('../../', import.meta.url))
const source = resolve(process.env.BN_V3_DIR || join(repo, '../Bottle-Neko-V2.2-Refactor/BottleNekoV3'))
export const publicDir = join(repo, 'data/sdk-local-v3')

export async function firebaseConfig() {
  const env = parse(await readFile(join(source, '.env')))
  const prefix = 'NUXT_PUBLIC_FIREBASE_CONFIG_'
  return Object.fromEntries(['API_KEY', 'AUTH_DOMAIN', 'PROJECT_ID', 'APP_ID', 'STORAGE_BUCKET', 'MESSAGING_SENDER_ID'].map(key => {
    const value = env[prefix + key]
    if (!value || value.startsWith('parity-')) throw new Error('Missing real V3 Firebase Web config: ' + key)
    return [prefix + key, value]
  }))
}

// Build an isolated copy. Only Firebase Web settings are used, never V3's .env or server keys.
export async function prepareSite() {
  const config = await firebaseConfig()
  const work = await mkdtemp(join(tmpdir(), 'bn-login-local-'))
  try {
    const cwd = join(work, 'BottleNekoV3')
    await mkdir(cwd)
    const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--',
      'app', 'layers', 'public', 'scripts', 'config', 'i18n', 'nuxt.config.ts', 'package.json', 'tsconfig.json',
      'service-worker', 'spa-loading-template.html', 'shared', 'server', 'modules', 'utils'], { cwd: source })
    execFileSync('tar', ['-cf', join(work, 'site.tar'), '--null', '-T', '-'], { cwd: source, input: files })
    execFileSync('tar', ['-xf', join(work, 'site.tar')], { cwd })
    const modules = join(source, 'node_modules')
    if (process.platform === 'darwin') execFileSync('cp', ['-cR', modules, cwd])
    else await cp(modules, join(cwd, 'node_modules'), { recursive: true, verbatimSymlinks: true })
    // This preview must never install a service worker on localhost.
    const nuxt = join(cwd, 'nuxt.config.ts')
    const localConfig = (await readFile(nuxt, 'utf8')).replace('  pwa,', '  pwa: { ...pwa, disable: true, client: { registerPlugin: false } },')
    await writeFile(nuxt, localConfig)
    const page = join(cwd, 'app/pages/developer/authorize.vue')
    const code = await readFile(page, 'utf8')
    if (!code.includes('https://auth.bottleneko.app') || !code.includes('web_message')) {
      throw new Error('Expected the V3 popup authorization page.')
    }
    await writeFile(page, code.replace('https://auth.bottleneko.app', issuer))
    const env = {
      PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: tmpdir(), NUXT_TELEMETRY_DISABLED: '1',
      ...config, NUXT_PUBLIC_SITE_URL: mainSite, NUXT_PUBLIC_WS_API_BASE_URL: mainSite,
      NUXT_PUBLIC_MEDIA_BASE_URL: 'https://images.bottleneko.app',
      NUXT_PUBLIC_IMGPROXY_BASE_URL: 'https://img.bottleneko.app',
      NUXT_PUBLIC_ADSENSE_ENABLED: 'false',
    }
    execFileSync(process.execPath, ['node_modules/nuxt/bin/nuxt.mjs', 'generate'], { cwd, env, stdio: 'inherit' })
    await mkdir(publicDir, { recursive: true, mode: 0o700 })
    await cp(join(cwd, '.output/public'), publicDir, { recursive: true })
  } finally {
    await rm(work, { force: true, recursive: true })
  }
}

if (import.meta.main) await prepareSite()
