import { locale, t } from './i18n.js'

export function sdkPage(origin, clientId) {
  const literal = text => JSON.stringify(t(text)).replaceAll('<', '\\u003c')
  const sdk = new URL('/sdk.js', origin).href
  const id = /^[a-f0-9-]{36}$/i.test(clientId) ? clientId : 'YOUR_SDK_CLIENT_ID'
  return `<!doctype html>
<html lang="${locale.value}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${t('我的 WS 牌組')}</title>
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
  <h1>${t('我的 WS 牌組')}</h1>
  <button id="bn-login">${t('使用貓罐子登入')}</button>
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

    // ${t('讓離開頁面或過期後才收到的回應失效。')}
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
      reset(${literal('授權已到期，請重新登入。')})
      return true
    }

    window.addEventListener('pagehide', () => reset(''))
    document.addEventListener('visibilitychange', expired)

    button.addEventListener('click', async () => {
      reset(${literal('請在貓罐子視窗中完成登入與授權。')})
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

        status.textContent = ${literal('正在讀取牌組…')}
        const decks = await bn.getMyDecks()
        if (current !== attempt || expired()) return
        for (const deck of decks) {
          const item = document.createElement('li')
          const title = deck.title || ${literal('未命名牌組')}
          const code = deck.code || ${literal('無代碼')}
          const access = deck.visibility === 'public' ? ${literal('公開')} : ${literal('私人')}
          item.textContent = [title, code, access].join(' · ')
          list.append(item)
        }
        status.textContent = ${literal('共 {0} 副牌組')}.replace('{0}', decks.length)
        button.disabled = false
      } catch (error) {
        if (current !== attempt) return
        const messages = {
          access_denied: ${literal('已取消授權')},
          popup_closed: ${literal('已關閉登入視窗，已取消授權。')},
          popup_blocked: ${literal('請允許彈出視窗後再試。')},
          invalid_client: ${literal('請確認網站來源與 SDK clientId。')},
          invalid_token: ${literal('授權已失效，請重新登入。')},
          rate_limited: ${literal('已達用量上限，請稍後再試。')}
        }
        reset(messages[error.code] || ${literal('無法取得牌組，請稍後再試。')})
      }
    })
  </script>
</body>
</html>`
}
