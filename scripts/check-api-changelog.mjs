import { createHash } from 'node:crypto'
import published from './published-api.json' with { type: 'json' }
import { apiOperations, developerApiVersion, openApi } from '../server/catalog.mjs'
import { apiReleases } from '../shared/api-changelog.mjs'

const { paths, components } = openApi('https://developers.bottleneko.app', 'live')
const toolNames = apiOperations.map(({ tool }) => tool)
function fingerprint(input, structural = false) {
  const contract = JSON.stringify(input, (key, value) => {
    // Ignore prose, not a schema property named "description" or "title".
    if (structural && typeof value === 'string' && ['summary', 'description', 'title'].includes(key)) return
    if (structural && ['example', 'examples'].includes(key) && !value?.type) return
    return value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]))
      : value
  })
  return createHash('sha256').update(contract).digest('hex')
}

const contractHash = fingerprint({ paths, components, toolNames })

// The release hash changes with documentation. These independent entries
// protect the published wire format even when a new release hash is supplied.
const current = {}
for (const [path, operations] of Object.entries(paths)) {
  if (/^\/v\d+(?:\/|$)/i.test(path)) {
    console.error('相容路徑不得列入公開 OpenAPI 規格：' + path)
    process.exitCode = 1
  }
  for (const [method, operation] of Object.entries(operations)) {
    current[method.toUpperCase() + ' ' + path] = fingerprint(operation, true)
  }
}
for (const [group, definitions] of Object.entries(components)) {
  for (const [name, definition] of Object.entries(definitions)) {
    current[group + '/' + name] = fingerprint(definition, true)
  }
}
for (const [key, hash] of Object.entries(published)) {
  if (current[key] === hash) continue
  console.error('已發布的 API 格式遭修改或移除，請保留原契約：' + key)
  process.exitCode = 1
}
const additions = Object.entries(current).filter(([name]) => !Object.hasOwn(published, name))
if (additions.length) {
  console.error('請審查新增介面並將下列項目附加至 scripts/published-api.json：')
  console.error(JSON.stringify(Object.fromEntries(additions), null, 2))
  process.exitCode = 1
}

if (process.argv.includes('--fingerprint')) {
  console.log(contractHash)
} else {
  const compareVersion = new Intl.Collator('en', { numeric: true }).compare
  const releasesValid = apiReleases.every((release, index) => (
    /^\d+\.\d+\.\d+$/.test(release.version)
    && /^\d{4}-\d{2}-\d{2}$/.test(release.date)
    && release.title.trim()
    && release.changes.length > 0
    && release.changes.every((change) => change.trim())
    && (index === 0 || (
      compareVersion(apiReleases[index - 1].version, release.version) > 0
      && apiReleases[index - 1].date >= release.date
    ))
  ))
  const latest = apiReleases[0]
  if (!releasesValid || latest?.version !== developerApiVersion || latest.contractHash !== contractHash) {
    console.error('API 版本或規格與版本紀錄不符。請在 shared/api-changelog.mjs 更新版本、日期、變更及串接調整。')
    console.error('執行 npm run changelog:check -- --fingerprint 可取得目前規格的指紋。')
    process.exitCode = 1
  }
}
