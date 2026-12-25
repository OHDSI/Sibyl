-- Execute after V1 and V4 in a disposable PostgreSQL database.
BEGIN;
DO $$
DECLARE
    study uuid;
    original timestamptz;
BEGIN
    INSERT INTO notebook.analysis_definition(name, spec)
      VALUES ('original','{}') RETURNING id, updated_at INTO study, original;
    UPDATE notebook.analysis_definition SET name='first', revision_number=1 WHERE id=study;
    BEGIN
        UPDATE notebook.analysis_definition SET name='stale', revision_number=1 WHERE id=study;
        RAISE EXCEPTION 'Stale writer was accepted' USING ERRCODE='P0004';
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
        IF SQLERRM NOT LIKE 'Study revision conflict%' THEN RAISE; END IF;
    END;
    UPDATE notebook.analysis_definition SET description='legacy edit' WHERE id=study;
    IF NOT EXISTS (
        SELECT 1 FROM notebook.analysis_definition
        WHERE id=study AND name='first' AND description='legacy edit'
          AND revision_number=3 AND updated_at > original
    ) THEN
        RAISE EXCEPTION 'Incorrect version or lost update';
    END IF;
END;
$$;
ROLLBACK;
