import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('WS database exposes only the parameterized public deck projections to the platform role', async (t) => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`
    CREATE ROLE developer_platform_reader LOGIN;
    CREATE ROLE unrelated_reader LOGIN;
    CREATE TABLE public.deck_list (
      deck_code varchar(100), deck_name varchar(200), deck_description text, updated_at timestamp(3),
      deck_card jsonb, is_public boolean, is_online boolean, author_uid text
    );
    INSERT INTO public.deck_list VALUES
      ('PUBLIC', 'Public deck', NULL, '2026-12-12 08:00:00', '["DAL/W79-001","DAL/W79-001","DAL/W79-002"]', TRUE, TRUE, 'owner-only'),
      ('PRIVATE', 'Private deck', 'Private description', '2026-12-12 08:00:00', '["PRIVATE"]', FALSE, TRUE, 'owner-only'),
      ('OFFLINE', 'Offline deck', NULL, '2026-12-12 08:00:00', '["OFFLINE"]', TRUE, FALSE, 'owner-only'),
      ('NULL_VISIBILITY', 'Unlisted deck', NULL, '2026-12-12 08:00:00', '["NULL"]', NULL, TRUE, 'owner-only');
  `)
  const migration = await readFile(new URL('../deploy/ws-public-deck.sql', import.meta.url), 'utf8')
  await db.exec(migration)
  await db.exec(migration)
  await db.exec("SET TIME ZONE 'Asia/Taipei'; SET ROLE developer_platform_reader")
  const publicDeck = await db.query("SELECT * FROM developer_api.ws_public_deck('PUBLIC')")
  assert.deepEqual(publicDeck.rows, [{ deck_card: ['DAL/W79-001', 'DAL/W79-001', 'DAL/W79-002'] }])
  const metadata = (await db.query("SELECT * FROM developer_api.ws_public_deck_metadata('PUBLIC', false)")).rows[0]
  assert.deepEqual(metadata, {
    code: 'PUBLIC', title: 'Public deck', description: null, updated_at: new Date('2026-12-12T08:00:00.000Z'), deck_card: null,
  })
  assert.deepEqual(
    (await db.query("SELECT * FROM developer_api.ws_public_deck_metadata('PUBLIC', true)")).rows,
    [{ ...metadata, deck_card: publicDeck.rows[0].deck_card }],
  )
  for (const code of ['PRIVATE', 'OFFLINE', 'NULL_VISIBILITY', 'MISSING']) {
    assert.deepEqual((await db.query('SELECT * FROM developer_api.ws_public_deck($1)', [code])).rows, [])
    for (const includeCards of [true, false]) {
      assert.deepEqual((await db.query('SELECT * FROM developer_api.ws_public_deck_metadata($1, $2)', [code, includeCards])).rows, [])
    }
  }
  await assert.rejects(db.query('SELECT * FROM developer_api.online_public_ws_decks'), /permission denied/)
  await assert.rejects(db.query('SELECT * FROM public.deck_list'), /permission denied/)
  await db.exec("RESET ROLE; UPDATE public.deck_list SET is_public = false WHERE deck_code = 'PUBLIC'; SET ROLE developer_platform_reader")
  assert.deepEqual((await db.query("SELECT * FROM developer_api.ws_public_deck_metadata('PUBLIC', true)")).rows, [])
  // WS Server's delete operation switches is_online off.
  await db.exec("RESET ROLE; UPDATE public.deck_list SET is_public = true, is_online = false WHERE deck_code = 'PUBLIC'; SET ROLE developer_platform_reader")
  assert.deepEqual((await db.query("SELECT * FROM developer_api.ws_public_deck_metadata('PUBLIC', true)")).rows, [])
  await db.exec("RESET ROLE; DELETE FROM public.deck_list WHERE deck_code = 'PUBLIC'; SET ROLE developer_platform_reader")
  assert.deepEqual((await db.query("SELECT * FROM developer_api.ws_public_deck_metadata('PUBLIC', true)")).rows, [])
  await db.exec('SET ROLE unrelated_reader')
  await assert.rejects(db.query("SELECT * FROM developer_api.ws_public_deck('PUBLIC')"), /permission denied/)
  await assert.rejects(db.query("SELECT * FROM developer_api.ws_public_deck_metadata('PUBLIC', true)"), /permission denied/)
})

test('personal deck projection is owner-bound, active-only, paginated and isolated from the public reader', async (t) => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`
    CREATE ROLE developer_platform_reader LOGIN;
    CREATE ROLE developer_account_reader LOGIN;
    CREATE TABLE public.deck_list (
      deck_id serial PRIMARY KEY, deck_code varchar(100), deck_name varchar(200), deck_description text,
      updated_at timestamp(3) DEFAULT '2026-12-17 01:02:03', deck_card jsonb,
      is_public boolean, is_online boolean, author_uid varchar(100)
    );
    INSERT INTO public.deck_list (deck_code, is_public, is_online, author_uid) VALUES
      ('A', true, true, 'alpha'), ('B', false, true, 'alpha'), ('C', null, true, 'alpha'),
      ('D', true, false, 'alpha'), ('E', false, true, 'beta'), ('F', true, null, 'alpha'),
      ('G', true, true, null), (null, false, true, 'alpha');
  `)
  for (const file of ['ws-public-deck', 'ws-account-decks', 'ws-account-decks']) {
    await db.exec(await readFile(new URL('../deploy/' + file + '.sql', import.meta.url), 'utf8'))
  }
  const list = async (uid, before = null, size = 101) =>
    (await db.query('SELECT * FROM developer_api.ws_account_decks($1, $2, $3)', [uid, before, size])).rows
  await db.exec("SET TIME ZONE 'Asia/Taipei'; SET ROLE developer_platform_reader")
  await assert.rejects(list('alpha'), /permission denied/)
  await db.exec('RESET ROLE; SET ROLE developer_account_reader')
  await assert.rejects(db.query('SELECT * FROM public.deck_list'), /permission denied/)
  await assert.rejects(db.query("SELECT * FROM developer_api.ws_public_deck('A')"), /permission denied/)
  const first = await list('alpha', null, 2)
  assert.deepEqual(first.map(({ code, visibility }) => [code, visibility]), [[null, 'private'], ['C', 'private']])
  assert.deepEqual((await list('alpha', first.at(-1).id)).map(row => row.code), ['B', 'A'])
  assert.deepEqual(await list('beta'), [{ id: 5, code: 'E', title: null, visibility: 'private', updated_at: new Date('2026-12-17T01:02:03Z') }])
  assert.deepEqual(await list(''), [])
  assert.deepEqual(await list("alpha' OR true --"), [])
})
