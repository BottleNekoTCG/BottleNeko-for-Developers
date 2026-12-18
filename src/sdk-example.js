export function sdkPage(origin, clientId) {
  const sdk = new URL('/sdk.js', origin).href
  const id = /^[a-f0-9-]{36}$/i.test(clientId) ? clientId : 'YOUR_SDK_CLIENT_ID'
  return `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>我的 WS 牌組</title>
  <style>
    body {
      margin: 2rem auto;
      max-width: 38rem;
      padding: 0 1rem;
      font: 1rem/1.6 system-ui, sans-serif;
      overflow-wrap: anywhere;
    }
    button { font: inherit; padding: .6rem 1rem; }
  </style>
</head>
<body>
  <h1>我的 WS 牌組</h1>
  <button id="bn-login">使用貓罐子登入</button>
  <p id="bn-status" role="status"></p>
  <ul id="bn-decks"></ul>

  <script src="${sdk}"></script>
  <script type="module">
    const button = document.querySelector('#bn-login')
    const status = document.querySelector('#bn-status')
    const list = document.querySelector('#bn-decks')
    let attempt = 0
    let expiresAt = 0
    let timer

    // 讓離開頁面或過期後才收到的回應失效。
    function reset(message) {
      attempt++
      clearTimeout(timer)
      expiresAt = 0
      list.replaceChildren()
      status.textContent = message
      button.disabled = false
    }

    function expired() {
      if (!expiresAt || Date.now() < expiresAt) return false
      reset('授權已到期，請重新登入。')
      return true
    }

    window.addEventListener('pagehide', () => reset(''))
    document.addEventListener('visibilitychange', expired)

    button.addEventListener('click', async () => {
      reset('請在貓罐子視窗中完成登入與授權。')
      const current = attempt
      button.disabled = true
      try {
        const bn = new BottleNeko({
          clientId: "${id}"
        })
        const { expiresIn } = await bn.login()
        if (current !== attempt) return
        expiresAt = Date.now() + expiresIn * 1000
        timer = setTimeout(expired, expiresIn * 1000)

        status.textContent = '正在讀取牌組…'
        const decks = await bn.getMyDecks()
        if (current !== attempt || expired()) return
        for (const deck of decks) {
          const item = document.createElement('li')
          const title = deck.title || '未命名牌組'
          const code = deck.code || '無代碼'
          const access = deck.visibility === 'public' ? '公開' : '私人'
          item.textContent = [title, code, access].join(' · ')
          list.append(item)
        }
        status.textContent = '共 ' + decks.length + ' 副牌組'
        button.disabled = false
      } catch (error) {
        if (current !== attempt) return
        const messages = {
          access_denied: '已取消授權',
          popup_closed: '已關閉登入視窗，已取消授權。',
          popup_blocked: '請允許彈出視窗後再試。',
          invalid_client: '請確認網站來源與 SDK clientId。',
          invalid_token: '授權已失效，請重新登入。',
          rate_limited: '已達用量上限，請稍後再試。'
        }
        reset(messages[error.code] || '無法取得牌組，請稍後再試。')
      }
    })
  </script>
</body>
</html>`
}
