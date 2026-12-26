# Scientific runtime

To provision Linux from source, install Pixi and run these commands at the repository root. The initial restore needs network access and may take several hours. Use the matching shell for subsequent [manual runs](../cli/README.md).

```sh
execution/environments/install.sh
export PATH="$PWD/execution/cli:$PATH"
pixi shell --manifest-path execution/hades/pyproject.toml
unset JAVA_TOOL_OPTIONS
```

The installer checks all three lockfile digests, checks the installed TreatmentPatterns patch against the upstream copy and uses the locked HADES restore. The study carries the complete renv.lock. The ARM64 provisioning subset is for restoration only. Never install packages from an incoming ZIP. At runtime the runner checks the study lock digest, operating system, architecture, R, Java, the driver digest, requested module packages, core dependency versions and locked Git revisions. The actual versions and driver digest are written to execution.json. Network runs additionally check DBI and DuckDB.

## Reproduce the scientific check

Use an empty disposable PostgreSQL database dedicated to the test. Configure site.yml as described in the CLI instructions with cdmDatabaseSchema set to cdm. The first run creates a schema and synthetic tables and leaves them for subsequent comparisons. No live CDM or patient data is needed. Use the Python supplied with the provisioned environment for the test harness.

```sh
R CMD build execution/SibylRunner
R CMD check --no-manual SibylRunner_1.0.0.tar.gz
python3 execution/environments/tests/fixture.py study.zip
python3 -B execution/environments/tests/check.py site.yml --seed --save-reference native.zip
sibyl-runner run study.zip --config site.yml --output cli.zip
python3 execution/tests/reference/compare_archives.py native.zip cli.zip
```

Omit --seed for an existing synthetic test database. The test requires 100 cohort entries and subjects from the observation-period definition. It compares R and CLI exports, queries the compressed Network DuckDB after decompression, forces a missing-CDM failure, and checks for schema leaks and publication on failure. The [integration workflow](../../.github/workflows/runner-integration.yml) builds a runner container, checks the R package with networking disabled and connects only a test database and runner to an internal Docker network. The default container entry point is compared with the native R output. The browser check covers the built viewer parcel up to its Shiny iframe boundary.

## Validation record

Local Linux AMD64 validation used the environment extracted from the pinned worker image in [Dockerfile](../docker/Dockerfile), PostgreSQL 17.12 and Debian libpostgresql-jdbc-java 42.7.7-1. The JDBC jar SHA-256 was `6116f49181869631995195ff389ad8079d980a39a2eaddf07ea581078611a9a5`. The study specification SHA-256 was `c38be3d706a8bbd5820402cdc583e7607f7aaf3a5b5f3c68d71a13b24dab91ad`.

| Dependency | Observed version |
| --- | --- |
| R | 4.4.3 |
| Java | 11.0.30-internal |
| Strategus | 1.4.0 |
| DatabaseConnector | 6.3.2 |
| SqlRender | 1.19.2 |
| ParallelLogger | 3.5.0 |
| CohortGenerator | 0.11.2 |
| rJava | 1.0-11 |
| DBI / DuckDB | 1.2.3 / 2.0.0 |

R CMD check --no-manual passed. Native R, CLI and the Network database all returned 100 subjects. Other scientific modules and ARM64 still require cross-runtime validation. This record covers the extracted AMD64 environment. The final Docker image requires its own CI run.
