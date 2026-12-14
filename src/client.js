export async function request(path, { method = 'GET', body, token, invitation, markdown = false } = {}) {
  const headers = { Accept: markdown ? 'text/markdown, application/json' : 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  if (invitation) headers.Authorization = `Invite ${invitation}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(path, {
    method,
    headers,
    credentials: token || invitation ? 'omit' : 'same-origin',
    cache: 'no-store',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (response.ok && (markdown || response.headers.get('Content-Type')?.startsWith('text/plain'))) return response.text()
  const data = await response.json()
  if (!response.ok) {
    const error = new Error(data.error?.message ?? data.message ?? '無法完成要求。')
    error.status = response.status
    error.code = data.error?.code
    error.retryAfter = response.headers.get('Retry-After')
    throw error
  }
  return data
}

export const dateTime = (value) => value == null ? '—' : new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23',
}).format(value)

export const number = (value) => new Intl.NumberFormat('zh-TW').format(value ?? 0)
export const normalizedSearch = (value) => value.normalize('NFKC').trim().toLowerCase()
export const statusLabels = { active: '使用中', paused: '已暫停', revoked: '已撤銷', expired: '已到期' }
export const tokenSupport = 'mailto:bottleneko2021@gmail.com?subject=' + encodeURIComponent('BottleNeko API token 補發')

export async function copyText(value) {
  if (!navigator.clipboard?.writeText) throw new Error('請選取內容並使用瀏覽器的複製功能。')
  await navigator.clipboard.writeText(value)
}
