export function applicationMailbox(value) {
  return (value ?? '').trim().toLowerCase().replace(
    /^([^@]+)@(gmail|googlemail)\.com$/,
    (_email, local) => local.split('+')[0].replaceAll('.', '') + '@gmail.com',
  )
}

export function applicationName(value) {
  return (value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, '')
}

export function applicationWebsite(value) {
  if (!value) return ''
  try {
    const url = new URL(value)
    if (!['https:', 'http:'].includes(url.protocol)) return ''
    return url.host.replace(/^www\./, '') + url.pathname.replace(/\/+$/, '')
  } catch {
    return ''
  }
}
