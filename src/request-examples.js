import { t } from './i18n.js'

// Only pass validated deck codes here. The developer's credential must never be
// interpolated into a copyable example.
export function requestExamples(url, body) {
  const json = body ? JSON.stringify(body) : ''
  const curl = [
    'curl --fail-with-body \\',
    '  -H "Authorization: Bearer $BOTTLENEKO_TOKEN" \\',
    ...(body ? ['  -H "Content-Type: application/json" \\', "  -d '" + json + "' \\"] : []),
    '  "' + url + '"',
  ]
  const js = [
    'const token = process.env.BOTTLENEKO_TOKEN',
    'if (!token) throw new Error(' + JSON.stringify(t('請設定 BOTTLENEKO_TOKEN')) + ')',
    'const response = await fetch("' + url + '", {',
    ...(body ? ['  method: "POST",', '  body: JSON.stringify(' + json + '),'] : []),
    '  headers: {',
    ...(body ? ['    "Content-Type": "application/json",'] : []),
    '    Authorization: "Bearer " + token',
    '  }',
    '})',
    'if (!response.ok) throw new Error("HTTP " + response.status)',
    'const data = await response.' + (body || !url.includes('format=txt') ? 'json' : 'text') + '()',
    ...(body ? ['for (const item of data) {', '  console.log(item.code, item.status, item.deck ?? item.txt ?? item.error)', '}'] : ['console.log(data)']),
  ]
  const python = [
    'import os, json',
    'from urllib.request import Request, urlopen',
    '',
    'request = Request(',
    '    "' + url + '",',
    ...(body ? ['    data=json.dumps(' + json + ').encode(),'] : []),
    '    headers={',
    ...(body ? ['        "Content-Type": "application/json",'] : []),
    '        "Authorization": "Bearer " + os.environ["BOTTLENEKO_TOKEN"]',
    '    }',
    ')',
    'with urlopen(request, timeout=15) as response:',
    '    print(' + (body || !url.includes('format=txt') ? 'json.load(response)' : 'response.read().decode("utf-8")') + ')',
  ]
  return { cURL: curl.join('\n'), 'Node.js': js.join('\n'), Python: python.join('\n') }
}
