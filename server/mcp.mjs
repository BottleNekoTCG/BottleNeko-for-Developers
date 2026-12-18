import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { operationPath } from '../shared/operation-path.mjs'
import { apiOperations, batchDeckLimit, deckCodePattern, deckFormats, developerApiVersion, openApi, txtOptionNote } from './catalog.mjs'
import { machineGuide } from './machine-docs.mjs'
import { previousGuidePath } from './api-compat.mjs'

const deckInput = z.object({
  code: z.string().regex(new RegExp(deckCodePattern)).describe('原始 WS 牌組網址最後的完整牌組碼'),
}).strict()
const usageInput = z.object({}).strict()
const outputs = {
  format: z.enum(deckFormats).describe('json 含牌組與基本卡片屬性，txt 為卡片 TXT，card 為牌組代碼、名稱與卡片 ID 及張數。' + txtOptionNote).optional(),
  group: z.boolean().describe('僅於 format=txt 時合併同卡張數。').optional(),
  rare: z.boolean().describe('僅於 format=txt 時去除稀有度後綴。').optional(),
  en: z.boolean().describe('僅於 format=txt 時轉換為英文卡號樣式。').optional(),
}
const guideInput = z.object({
  format: z.enum(['markdown', 'openapi']).optional().describe('預設取得 Markdown 指南；選 openapi 取得完整的 OpenAPI JSON'),
}).strict()

export function createBottleNekoMcp(app, { origin, mode, issuer }) {
  const resourceUri = `${origin}/api/docs/guide.md`
  return createMcpHandler(({ authInfo }) => {
    if (!authInfo) throw new Error('MCP authentication context missing')
    const server = new McpServer({
      name: 'bottleneko-developers', title: 'BottleNeko 開發者平台', version: developerApiVersion,
    }, {
      instructions: 'Use get_developer_guide or the developer-guide resource to retrieve integration documentation for the current token. Use get_token_usage for live limits before calling deck tools.',
    })
    for (const operation of apiOperations) {
      server.registerTool(operation.tool, {
        title: operation.name,
        description: operation.description,
        inputSchema: operation.body
          ? z.object({ codes: z.array(deckInput.shape.code).min(1).max(batchDeckLimit), ...outputs }).strict()
          : operation.scope ? deckInput.extend(outputs) : usageInput,
        annotations: { readOnlyHint: true },
      }, async (params) => {
        // Use the same authorization, quota and logging path as REST clients.
        const { code, codes, ...query } = params
        const response = await app.inject({
          method: operation.method,
          url: operationPath(operation.path, { code }, query),
          ...(codes ? { payload: { codes } } : {}),
          headers: { authorization: `Bearer ${authInfo.token}` },
        })
        const data = response.headers['content-type']?.startsWith('text/plain') ? { txt: response.body } : response.json()
        const failed = response.statusCode >= 400
        const retry = response.headers['retry-after']
        const result = failed ? { status: response.statusCode, ...data, ...(retry ? { retryAfter: Number(retry) } : {}) }
          : Array.isArray(data) ? { results: data } : data
        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          structuredContent: result,
          ...(failed ? { isError: true } : {}),
        }
      })
    }
    const guide = () => machineGuide(origin, issuer)
    // The stateless server is per request. Honor saved resource URIs without
    // publishing duplicate resources in resources/list.
    const readUri = authInfo.extra?.resourceUri === origin + previousGuidePath ? origin + previousGuidePath : resourceUri
    server.registerResource('developer-guide', readUri, {
      title: '開發者串接指南',
      description: '最新版 REST API、MCP 工具與配額規則',
      mimeType: 'text/markdown',
    }, async () => ({
      contents: [{ uri: readUri, mimeType: 'text/markdown', text: guide() }],
    }))
    server.registerTool('get_developer_guide', {
      title: '讀取開發者串接指南',
      description: '取得最新版 Markdown 串接指南或 OpenAPI JSON，免扣牌組配額。',
      inputSchema: guideInput,
      annotations: { readOnlyHint: true },
    }, async ({ format }) => {
      if (format === 'openapi') {
        const specification = openApi(origin, mode, issuer)
        return {
          content: [{ type: 'text', text: JSON.stringify(specification) }],
          structuredContent: { sourceUrl: origin + '/api/docs/openapi.json', mimeType: 'application/json', specification },
        }
      }
      const text = guide()
      return {
        content: [{ type: 'text', text }],
        structuredContent: { sourceUrl: resourceUri, mimeType: 'text/markdown', text },
      }
    })
    return server
  }, { maxSubscriptions: 0 })
}
