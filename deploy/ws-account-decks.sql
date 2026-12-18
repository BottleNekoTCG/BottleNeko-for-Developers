-- Apply separately in ws_db. Use a dedicated LOGIN with no membership in
-- developer_platform_reader and no table privileges. Never grant this to the public reader.
BEGIN;
CREATE SCHEMA IF NOT EXISTS developer_api;
REVOKE ALL ON SCHEMA developer_api FROM PUBLIC;
CREATE OR REPLACE FUNCTION developer_api.ws_account_decks(owner_uid text, before_id integer, page_size integer)
RETURNS TABLE (id integer, code text, title text, visibility text, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT d.deck_id, d.deck_code::text, d.deck_name::text,
         CASE WHEN d.is_public IS TRUE THEN 'public' ELSE 'private' END,
         d.updated_at AT TIME ZONE 'UTC'
    FROM public.deck_list AS d
   WHERE owner_uid <> '' AND d.author_uid = owner_uid AND d.is_online IS TRUE
     AND (before_id IS NULL OR d.deck_id < before_id)
   ORDER BY d.deck_id DESC
   LIMIT LEAST(101, GREATEST(0, page_size));
$$;
REVOKE ALL ON FUNCTION developer_api.ws_account_decks(text, integer, integer) FROM PUBLIC;
GRANT USAGE ON SCHEMA developer_api TO developer_account_reader;
GRANT EXECUTE ON FUNCTION developer_api.ws_account_decks(text, integer, integer) TO developer_account_reader;
COMMIT;
