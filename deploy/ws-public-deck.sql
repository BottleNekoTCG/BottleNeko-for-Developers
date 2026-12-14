-- Run inside ws_db as a migration owner with SELECT on public.deck_list.
-- Provision developer_platform_reader as a dedicated LOGIN before running.
BEGIN;
CREATE SCHEMA IF NOT EXISTS developer_api;
REVOKE ALL ON SCHEMA developer_api FROM PUBLIC;

CREATE OR REPLACE VIEW developer_api.online_public_ws_decks AS
  SELECT deck_code::text AS code, deck_name::text AS title, deck_description AS description,
         updated_at AT TIME ZONE 'UTC' AS updated_at, deck_card
    FROM public.deck_list
   WHERE is_online IS TRUE
     AND is_public IS TRUE;

REVOKE ALL ON developer_api.online_public_ws_decks FROM PUBLIC, developer_platform_reader;

CREATE OR REPLACE FUNCTION developer_api.ws_public_deck(requested_code text)
RETURNS TABLE (deck_card jsonb)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT d.deck_card
    FROM developer_api.online_public_ws_decks AS d
   WHERE d.code = requested_code;
$$;

CREATE OR REPLACE FUNCTION developer_api.ws_public_deck_metadata(requested_code text, include_cards boolean)
RETURNS TABLE (code text, title text, description text, updated_at timestamptz, deck_card jsonb)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT d.code, d.title, d.description, d.updated_at,
         CASE WHEN include_cards IS TRUE THEN d.deck_card END
    FROM developer_api.online_public_ws_decks AS d
   WHERE d.code = requested_code;
$$;

REVOKE ALL ON FUNCTION developer_api.ws_public_deck(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION developer_api.ws_public_deck_metadata(text, boolean) FROM PUBLIC;
GRANT USAGE ON SCHEMA developer_api TO developer_platform_reader;
GRANT EXECUTE ON FUNCTION developer_api.ws_public_deck(text) TO developer_platform_reader;
GRANT EXECUTE ON FUNCTION developer_api.ws_public_deck_metadata(text, boolean) TO developer_platform_reader;
COMMIT;
