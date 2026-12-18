// Keep the offline fallback independent of the app bundle and all user data.
const saved = document.cookie.match(/(?:^|;\s*)bn_lang=(zh-Hant|ja|en)(?:;|$)/)?.[1]
const language = saved ?? navigator.languages.map(tag => tag.split('-')[0]).find(tag => ['zh', 'ja', 'en'].includes(tag))
const offlineText = {
  en: ['You’re offline', 'Reconnect to use the API documentation and admin console.', 'Back to home'],
  ja: ['オフラインです', '再接続すると API 文書と管理画面を利用できます。', 'ホームに戻る'],
}
if (offlineText[language]) {
  const [title, message, link] = offlineText[language]
  document.documentElement.lang = language
  document.title = title + ' | BottleNeko Developers'
  document.querySelector('h1').textContent = title
  document.querySelector('p').textContent = message
  document.querySelector('a').textContent = link
}
