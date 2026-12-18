import en from './locales/en.json' with { type: 'json' }
import ja from './locales/ja.json' with { type: 'json' }

export const languages = { 'zh-Hant': '繁體中文', en: 'English', ja: '日本語' }
export const socialLocales = { 'zh-Hant': 'zh_TW', en: 'en_US', ja: 'ja_JP' }
const catalogs = { en, ja }

export function resolveLocale(preference, accept = '') {
  if (typeof preference === 'string' && Object.hasOwn(languages, preference)) return preference
  const choices = accept.split(',').map(item => {
    const [tag, weight = '1'] = item.trim().toLowerCase().split(/\s*;\s*q=/)
    return { language: tag.split('-')[0], weight: Number(weight) }
  }).filter(({ weight }) => weight > 0 && weight <= 1)
  for (const { language } of choices.sort((a, b) => b.weight - a.weight)) {
    if (language === 'zh') return 'zh-Hant'
    if (Object.hasOwn(catalogs, language)) return language
  }
  return 'zh-Hant'
}

export function translate(locale, source) {
  const catalog = catalogs[locale]
  return catalog && Object.hasOwn(catalog, source) ? catalog[source] : source
}

export function localizeInfo(locale, info) {
  const title = info.title.split('｜').map(part => translate(locale, part)).join(locale === 'en' ? ' | ' : '｜')
  return { ...info, title, description: translate(locale, info.description) }
}
