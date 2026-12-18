import { languages, resolveLocale, translate } from '../shared/i18n.mjs'
import { readCookie } from './security.mjs'

// Only HTML pages and the web app manifest use content negotiation.
export function siteLocale(request, reply) {
  const selected = request.query.lang
  const explicit = typeof selected === 'string' && Object.hasOwn(languages, selected)
  const saved = readCookie(request.headers.cookie, 'bn_lang')
  const locale = resolveLocale(explicit ? selected : saved, request.headers['accept-language'])
  if (explicit) reply.header('Set-Cookie', 'bn_lang=' + locale + '; Path=/; Max-Age=31536000; SameSite=Lax')
  reply.header('Vary', 'Cookie, Accept-Language').header('Content-Language', locale).header('Cache-Control', 'no-store')
  return locale
}

export function languageLinks(locale) {
  const links = Object.entries(languages).map(([id, name]) =>
    '<a lang="' + id + '" href="?lang=' + id + '"' + (id === locale ? ' aria-current="true"' : '') + '>' + name + '</a>')
  return '<div class="languages" role="group" aria-label="' + translate(locale, '語言') + '">' + links.join('') + '</div>'
}
