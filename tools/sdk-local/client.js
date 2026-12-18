/* global window, document, navigator */
;(() => {
  const byId = (id) => document.getElementById(id)
  const login = byId('login')
  const load = byId('load')
  const session = byId('session')
  const status = byId('status')
  const messages = {
    popup_blocked: '登入視窗被封鎖了。請允許本站開啟彈出視窗後再試。',
    popup_closed: '登入視窗已關閉，尚未取得授權。',
    access_denied: '已取消授權。',
    login_timeout: '登入逾時，請重新登入。',
    login_in_progress: '請在已開啟的視窗完成登入。',
    invalid_client: '請使用本機測試服務提供的完整網址，確認主機名稱和連接埠一致。',
    invalid_token: '授權已失效，請重新登入。',
    rate_limited: '已達用量上限，請稍後再試。',
    network_error: '無法連線，請確認本機服務及網路連線後再試。',
    invalid_response: '收到無效的回應，請稍後再試。',
  }
  let client
  let accessToken
  let expiresAt
  let timer

  function clear(message = '') {
    window.clearInterval(timer)
    client = null
    accessToken = ''
    expiresAt = 0
    session.hidden = true
    for (const id of ['token', 'scope', 'seconds', 'summary', 'decks']) byId(id).replaceChildren()
    login.hidden = false
    login.disabled = false
    load.disabled = false
    status.textContent = message
  }

  function active() {
    if (!accessToken) return false
    const seconds = Math.ceil((expiresAt - Date.now()) / 1000)
    if (seconds <= 0) {
      clear(messages.invalid_token)
      return false
    }
    byId('seconds').textContent = seconds
    return true
  }

  function showToken(visible) {
    byId('token').textContent = visible ? accessToken : '••••••••••••'
    byId('toggle').textContent = visible ? '隱藏' : '顯示'
  }

  login.addEventListener('click', async () => {
    login.disabled = true
    status.textContent = '請在貓罐子視窗中完成登入與授權。'
    let current
    try {
      current = new window.BottleNeko({ clientId: window.sdkClientId })
      client = current
      const result = await current.login()
      if (current !== client) return
      accessToken = result.accessToken
      expiresAt = Date.now() + result.expiresIn * 1000
      byId('scope').textContent = result.scope
      showToken(true)
      active()
      timer = window.setInterval(active, 1000)
      status.textContent = ''
      login.hidden = true
      session.hidden = false
    } catch (error) {
      if (!current || current === client) clear(messages[error.code] ?? '登入失敗，請重新整理後再試。')
    }
  })

  byId('toggle').addEventListener('click', () => {
    if (active()) showToken(byId('token').textContent !== accessToken)
  })
  byId('copy').addEventListener('click', async () => {
    if (!active()) return
    const current = client
    try {
      await navigator.clipboard.writeText(accessToken)
      if (current === client) status.textContent = '已複製到剪貼簿，請妥善保管。'
    } catch {
      if (current === client) status.textContent = '無法寫入剪貼簿，請顯示 token 後手動複製。'
    }
  })

  function renderDecks(decks) {
    const list = document.createDocumentFragment()
    let publicCount = 0
    for (const deck of decks) {
      const item = document.createElement('li')
      const details = document.createElement('div')
      const code = document.createElement('code')
      const badge = document.createElement('span')
      const isPublic = deck.visibility === 'public'
      if (isPublic) publicCount++
      details.textContent = deck.title || '未命名牌組'
      code.textContent = deck.code || '無代碼'
      badge.textContent = isPublic ? '公開' : '私人'
      details.append(code)
      item.append(details, badge)
      list.append(item)
    }
    byId('summary').textContent = `共 ${decks.length} 副 · 公開 ${publicCount} · 私人 ${decks.length - publicCount}`
    byId('decks').replaceChildren(list)
  }

  load.addEventListener('click', async () => {
    if (!active()) return
    const current = client
    load.disabled = true
    byId('summary').textContent = '正在讀取牌組…'
    byId('decks').replaceChildren()
    try {
      const decks = await current.getMyDecks()
      if (current === client && active()) renderDecks(decks)
    } catch (error) {
      if (current !== client) return
      if (error.code === 'invalid_token') clear(messages.invalid_token)
      else byId('summary').textContent = messages[error.code] ?? '無法讀取牌組，請稍後再試。'
    } finally {
      if (current === client) load.disabled = false
    }
  })

  byId('clear').addEventListener('click', () => clear('已清除此頁資料。已複製的 token 在到期前仍可能有效。'))
  window.addEventListener('pagehide', () => clear())
  document.addEventListener('visibilitychange', active)
  if (window.BottleNeko && window.sdkClientId) login.disabled = false
  else status.textContent = '無法載入 SDK 或本機設定，請確認服務後重新整理。'
})()
