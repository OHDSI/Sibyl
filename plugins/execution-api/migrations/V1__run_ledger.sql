CREATE SCHEMA IF NOT EXISTS execution;
-- Never expose this schema through PostGraphile. Requests include study definitions.
CREATE TABLE IF NOT EXISTS execution.runs (
    id uuid PRIMARY KEY,
    site_id text NOT NULL,
    owner_id text NOT NULL,
    request_key text NOT NULL,
    version bigint NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    document jsonb NOT NULL,
    UNIQUE (site_id, owner_id, request_key),
    CHECK (id::text = document->>'id')
);
CREATE INDEX IF NOT EXISTS execution_runs_owner ON execution.runs (site_id, owner_id, created_at DESC);
REVOKE ALL ON SCHEMA execution FROM PUBLIC;

-- Run the compare-and-set inside PostgreSQL. A read followed by a DuckDB
-- UPDATE on an attached table would race a second Trex function worker.
CREATE OR REPLACE FUNCTION execution.reserve_run(
    p_site text, p_owner text, p_key text, p_record jsonb
) RETURNS void LANGUAGE SQL AS $$
    INSERT INTO execution.runs(id, site_id, owner_id, request_key, document)
    VALUES ((p_record->>'id')::uuid, p_site, p_owner, p_key, p_record)
    ON CONFLICT (site_id, owner_id, request_key) DO NOTHING
$$;

CREATE OR REPLACE FUNCTION execution.advance_run(
    p_site text, p_owner text, p_version bigint, p_record jsonb
) RETURNS void LANGUAGE SQL AS $$
    UPDATE execution.runs SET document = p_record, version = version + 1
    WHERE id = (p_record->>'id')::uuid AND site_id = p_site AND owner_id = p_owner AND version = p_version
$$;
