import pg from 'pg'

const fixtures = {
  DEMO2026: {
    public: true, online: true, title: '示範牌組', description: 'BottleNeko 開發者測試牌組。',
    author: { name: '示範作者', head: 'https://example.test/avatar.png', role: 'fixture' },
    cards: ['DAL/W79-001', 'DAL/W79-001', 'DAL/W79-002', 'DAL/W79-003'],
  },
  LEGACY2026: { public: true, online: true, cards: 'DAL/W79-001; DAL/W79-002; DAL/W79-001;' },
  TEXT2026: {
    public: true, online: true,
    cards: ['DAL/W79-001SP', 'DAL/W79-002', 'DAL/W79-001', 'DAL/W79-001SP', 'DAL/W79-999'],
    missingCardDetail: 'DAL/W79-999',
  },
  PRIVATE2026: { public: false, online: true, cards: ['DAL/W79-001'] },
  HIDDEN2026: { public: true, online: false, cards: ['DAL/W79-001'] },
  DELETED2026: { public: true, online: false, title: '已刪除的測試牌組', cards: ['DAL/W79-001'] },
  UNLISTED2026: { public: null, online: true, cards: ['DAL/W79-001'] },
}

export function createFixtureReader() {
  return {
    async read(code, { includeDetails = true } = {}) {
      const deck = Object.hasOwn(fixtures, code) ? fixtures[code] : null
      if (deck?.public !== true || deck?.online !== true) return undefined
      const record = {
        code, title: deck.title ?? null, description: deck.description ?? null,
        deck_card: deck.cards,
      }
      if (!includeDetails) return record
      record.ws = {
        code, isPublic: true, isOnline: true, author: deck.author,
        cards: cardIds(deck.cards).filter((id) => id !== deck.missingCardDetail).map((id) => ({
          id, title: '示範卡 ' + id, type: 'キャラ', color: 'Y', level: 0, cost: 0, attack: 1500, soul: 1,
          rare: 'C', trigger: ['soul', 'soul'], feature: ['示範特徵'], effect: '示範效果', price: { number: 100 },
        })),
        seriesCodes: ['DAL'], series: [], colors: [], decklog: [], decklogEn: [],
      }
      return record
    },
    async close() {},
  }
}

export function createPostgresReader(connectionString) {
  const pool = new pg.Pool({
    connectionString,
    max: 4,
    connectionTimeoutMillis: 2000,
    statement_timeout: 2500,
    query_timeout: 3000,
  })
  pool.on('error', () => {})
  return {
    async read(code, { includeDetails = true } = {}) {
      const { rows } = await pool.query(
        'SELECT code, title, description, deck_card FROM developer_api.ws_public_deck_metadata($1, $2)',
        [code, true],
      )
      const deck = rows[0]
      if (!deck || !includeDetails) return deck
      // The DB check requires public and online flags before reading the WS detail.
      // The WS response must independently confirm public access in case visibility changed.
      const response = await fetch('https://api.bottleneko.app/decks/' + encodeURIComponent(code), {
        headers: { Accept: 'application/json' }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
      })
      if (response.status === 404) return undefined
      if (!response.ok) throw new Error('WS deck detail unavailable')
      const ws = await response.json()
      if (ws.code !== code || ws.isPublic !== true || ws.isOnline !== true) return undefined
      if (!Array.isArray(ws.cards) || !ws.cards.every((card) => typeof card?.id === 'string')) throw new Error('Invalid WS deck detail')
      return { ...deck, ws }
    },
    async close() { await pool.end() },
  }
}

function cardIds(cards) {
  const list = typeof cards === 'string' ? cards.split(';').map((card) => card.trim()).filter(Boolean) : cards
  if (!Array.isArray(list)) throw new Error('Invalid public deck content')
  return list.map((item) => {
    if (typeof item !== 'string' || !item.trim()) throw new Error('Invalid public deck card')
    return item.trim()
  })
}

function countCards(ids) {
  const counts = new Map()
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
  return Array.from(counts, ([cardId, quantity]) => ({ cardId, quantity }))
}

export function deckText(deck, { group, rare, en }) {
  // The main site's Card TXT exporter uses the cards returned by WS deck detail.
  const ids = deck.ws.cards.map(({ id }) => {
    if (rare) id = id.replace(/[A-Z]+$/, '')
    if (en) id = id.replace(/-(\d+)/, '-E$1')
    return id
  })
  return countCards(ids).map(({ cardId, quantity }) => group
    ? `${cardId} ${quantity}`
    : Array(quantity).fill(cardId).join('\n')).join('\n')
}

export function deckCardList(deck) {
  return { code: deck.code, title: deck.title, cards: countCards(cardIds(deck.deck_card)) }
}

const textOrNull = (value) => typeof value === 'string' ? value : null
const integerOrNull = (value) => Number.isInteger(value) ? value : null
const textList = (value) => Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []

function publicDeckCard(id, card = {}) {
  return {
    id,
    title: textOrNull(card.title),
    type: textOrNull(card.type),
    color: textOrNull(card.color),
    level: integerOrNull(card.level),
    cost: integerOrNull(card.cost),
    attack: integerOrNull(card.attack),
    soul: integerOrNull(card.soul),
    rare: textOrNull(card.rare),
    trigger: textList(card.trigger),
    feature: textList(card.feature),
    effect: textOrNull(card.effect),
  }
}

export function deckResponse(deck) {
  const { author, cards } = deck.ws
  const cardsById = new Map(cards.map((card) => [card.id, card]))
  return {
    name: deck.title,
    code: deck.code,
    cards: cardIds(deck.deck_card).map((id) => publicDeckCard(id, cardsById.get(id))),
    author: author ? { name: textOrNull(author.name), head: textOrNull(author.head) } : null,
    title: deck.title,
    description: deck.description,
  }
}
