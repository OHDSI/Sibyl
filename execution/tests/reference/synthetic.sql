-- Minimal synthetic OMOP subset for connection tests. Use a disposable schema.
CREATE TABLE person (person_id bigint PRIMARY KEY, gender_concept_id integer,
  year_of_birth integer, month_of_birth integer, day_of_birth integer, race_concept_id integer,
  ethnicity_concept_id integer);
INSERT INTO person
  SELECT i, CASE WHEN i % 2 = 0 THEN 8507 ELSE 8532 END, 1950 + i % 40, 1, 1, 0, 0
  FROM generate_series(1,100) AS people(i);
CREATE TABLE observation_period (observation_period_id bigint PRIMARY KEY, person_id bigint,
  observation_period_start_date date, observation_period_end_date date, period_type_concept_id integer);
INSERT INTO observation_period SELECT person_id, person_id, DATE '2015-01-01', DATE '2024-12-31', 0 FROM person;
