-- The PostGraphile patch may carry the revision observed by the editor.
-- PostgreSQL evaluates this trigger against the latest row under the write
-- lock, including after a competing transaction commits. Older clients omit
-- revision_number and still advance the version seen by newer editors.
ALTER TABLE notebook.analysis_definition
    ADD COLUMN IF NOT EXISTS revision_number INTEGER NOT NULL DEFAULT 1;

CREATE OR REPLACE FUNCTION notebook.advance_analysis_revision()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.revision_number IS DISTINCT FROM OLD.revision_number THEN
        RAISE EXCEPTION 'Study revision conflict. Export changes before reopening.'
            USING ERRCODE = 'P0001';
    END IF;
    NEW.revision_number := OLD.revision_number + 1;
    NEW.updated_at := greatest(clock_timestamp(), OLD.updated_at + interval '1 millisecond');
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS advance_analysis_revision ON notebook.analysis_definition;
CREATE TRIGGER advance_analysis_revision
    BEFORE UPDATE ON notebook.analysis_definition
    FOR EACH ROW EXECUTE FUNCTION notebook.advance_analysis_revision();
