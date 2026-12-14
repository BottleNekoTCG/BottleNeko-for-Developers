import { createPrivateKey } from 'node:crypto'
import { App } from '@octokit/app'
import { Octokit } from '@octokit/core'
import { feedbackRepository } from '../shared/feedback.mjs'

const [owner, repo] = new URL(feedbackRepository).pathname.slice(1).split('/')
const listIssues = 'GET /repos/{owner}/{repo}/issues'

function issueText(item) {
  const marker = '<!-- bottleneko-feedback:' + item.id + ' -->'
  const fence = '`'.repeat(Math.max(3, ...Array.from(item.description.matchAll(/`+/g), (match) => match[0].length + 1)))
  return {
    marker,
    title: ('[' + item.type + '] ' + item.title).replaceAll('@', '@\u200b'),
    body: '### 回饋內容\n\n' + fence + '\n' + item.description + '\n' + fence
      + '\n\n### 平台 API 版本\n\n' + item.api_version + '\n\n' + marker,
  }
}

export async function createGithubFeedbackPublisher({ appId, installationId, slug, privateKey, fetch: requestFetch = fetch }) {
  const api = Octokit.defaults({
    request: {
      fetch(url, options = {}) {
        const deadline = AbortSignal.timeout(8_000)
        return requestFetch(url, {
          ...options,
          signal: options.signal ? AbortSignal.any([options.signal, deadline]) : deadline,
        })
      },
    },
  })
  const app = new App({ appId, privateKey, Octokit: api })
  const client = await app.getInstallationOctokit(installationId)
  const botLogins = new Set([slug + '[bot]', 'github-actions[bot]'])

  async function previouslyPublished(item, marker) {
    if (item.attempts < 2) return null
    const since = new Date(item.created_at).toISOString()
    const per_page = 100
    for (let page = 1; ; page++) {
      const { data } = await client.request(listIssues, { owner, repo, state: 'all', since, per_page, page })
      const matching = data.find((issue) =>
        !issue.pull_request && botLogins.has(issue.user?.login) && issue.body?.trimEnd().endsWith(marker))
      if (matching || data.length < per_page) return matching
    }
  }

  return {
    async publish(item) {
      const { marker, title, body } = issueText(item)
      const existing = await previouslyPublished(item, marker)
      if (existing) return existing.number
      const { data } = await client.request('POST /repos/{owner}/{repo}/issues', { owner, repo, title, body })
      if (!Number.isSafeInteger(data.number) || data.number < 1) throw new Error('GitHub returned an invalid issue number')
      return data.number
    },
    async verify() {
      const { data: installation } = await app.octokit.request('GET /repos/{owner}/{repo}/installation', { owner, repo })
      const { data: access } = await client.request('GET /installation/repositories')
      if (installation.id !== installationId || installation.app_slug !== slug || installation.permissions.issues !== 'write'
        || access.total_count !== 1 || access.repositories[0]?.full_name !== owner + '/' + repo) {
        throw new Error('GitHub App installation must have Issues write access on the feedback repository only')
      }
      await client.request(listIssues, { owner, repo, per_page: 1 })
    },
  }
}

export async function githubFeedbackPublisherFromEnv(env) {
  const values = [env.FEEDBACK_GITHUB_APP_ID, env.FEEDBACK_GITHUB_INSTALLATION_ID, env.FEEDBACK_GITHUB_APP_SLUG, env.FEEDBACK_GITHUB_PRIVATE_KEY_BASE64]
  if (!values.some(Boolean)) return null
  const [appId, installationId, slug, encodedKey] = values
  if (!/^\d+$/.test(appId ?? '') || !/^\d+$/.test(installationId ?? '') || !/^[a-z0-9-]+$/.test(slug ?? '') || !encodedKey) {
    throw new Error('Incomplete GitHub feedback App configuration')
  }
  const privateKey = Buffer.from(encodedKey, 'base64').toString('utf8')
  if (createPrivateKey(privateKey).asymmetricKeyType !== 'rsa') throw new Error('GitHub feedback App requires an RSA private key')
  return createGithubFeedbackPublisher({ appId: Number(appId), installationId: Number(installationId), slug, privateKey })
}
