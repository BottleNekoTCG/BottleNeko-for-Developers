import { ref } from 'vue'
import { languages, resolveLocale, translate } from '../shared/i18n.mjs'

function initialLocale() {
  const query = new URLSearchParams(location.search).get('lang')
  const saved = document.cookie.match(/(?:^|;\s*)bn_lang=([^;]+)/)?.[1]
  return resolveLocale(Object.hasOwn(languages, query) ? query : saved, navigator.languages.join(','))
}

export const locale = ref(initialLocale())
document.documentElement.lang = locale.value
if (new URLSearchParams(location.search).has('lang')) setLocale(locale.value)

export function setLocale(value) {
  if (!Object.hasOwn(languages, value)) return
  locale.value = value
  document.documentElement.lang = value
  document.cookie = 'bn_lang=' + value + '; Path=/; Max-Age=31536000; SameSite=Lax'
  const url = new URL(location.href)
  if (url.searchParams.has('lang')) {
    url.searchParams.delete('lang')
    history.replaceState(history.state, '', url)
  }
}

export function t(source, ...values) {
  const text = translate(locale.value, source)
  return values.length ? text.replace(/\{(\d+)\}/g, (_, i) => values[i]) : text
}

// Slot children are links, code or dynamic values. Keep them as Vue nodes,
// so translations control their order without interpreting HTML.
export function Message({ text }, { slots }) {
  const nodes = slots.default?.() ?? []
  return t(text).split(/\{(\d+)\}/).map((part, i) => i % 2 ? nodes[Number(part)] : part)
}
Message.props = ['text']
