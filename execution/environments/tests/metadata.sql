-- Run after execution/tests/reference/synthetic.sql in a disposable test schema.
CREATE TABLE cdm_source (
  cdm_source_name text, cdm_source_abbreviation text, cdm_holder text,
  source_release_date date, cdm_release_date date, cdm_version text,
  vocabulary_version text, cdm_version_concept_id integer
);
INSERT INTO cdm_source VALUES
  ('Sibyl Synthetic', 'SYN', 'Synthetic', DATE '2025-01-01', DATE '2025-01-01', '5.4', 'synthetic', 756265);
CREATE TABLE vocabulary (vocabulary_id text, vocabulary_version text);
INSERT INTO vocabulary VALUES ('None', 'synthetic');
CREATE TABLE IF NOT EXISTS concept (concept_id integer PRIMARY KEY);
CREATE TABLE concept_ancestor (ancestor_concept_id integer, descendant_concept_id integer);
