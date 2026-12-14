import { createHash } from 'node:crypto'
import { apiOperations, developerApiVersion, openApi } from '../server/catalog.mjs'
import { apiReleases } from '../shared/api-changelog.mjs'

const { paths, components } = openApi('https://developers.bottleneko.app', 'live')
const toolNames = apiOperations.map(({ tool }) => tool)
const contract = JSON.stringify({ paths, components, toolNames }, (_key, value) => (
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]))
    : value
))
const contractHash = createHash('sha256').update(contract).digest('hex')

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
