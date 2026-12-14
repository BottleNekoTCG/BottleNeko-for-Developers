export function operationPath(template, params, query = {}) {
  const path = template.replace(/\{(\w+)\}/g, (_, name) => encodeURIComponent(params[name]))
  const search = new URLSearchParams(query).toString()
  return search ? path + '?' + search : path
}
