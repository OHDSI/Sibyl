-- Bunny verifies the OMOP domain tables before processing a Person query.
CREATE TABLE observation (person_id bigint, observation_concept_id integer, observation_date date);
CREATE TABLE condition_occurrence (person_id bigint, condition_concept_id integer, condition_start_date date);
CREATE TABLE measurement (person_id bigint, measurement_concept_id integer, measurement_date date);
CREATE TABLE drug_exposure (person_id bigint, drug_concept_id integer, drug_exposure_start_date date);
CREATE TABLE concept (concept_id integer PRIMARY KEY, domain_id varchar(20));
INSERT INTO concept VALUES (8507,'Gender'),(8532,'Gender');
ALTER TABLE concept ADD COLUMN concept_name varchar(20);
UPDATE concept SET concept_name = CASE WHEN concept_id = 8507 THEN 'Male' ELSE 'Female' END;
CREATE TABLE procedure_occurrence (person_id bigint, procedure_concept_id integer);
CREATE TABLE specimen (person_id bigint, specimen_concept_id integer);
