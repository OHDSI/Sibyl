# Study execution and discovery

Candidate for evaluation with synthetic data. The D2E deployments, their registrations and historical runs stay in place. No published release or clinical validation is implied.

## Choose a deployment

| Setting | Standalone services | What the user can do |
| --- | --- | --- |
| designer (Compose default) | Existing Sibyl stack | Design, save, export a revision, run externally and return results |
| prefect | Base stack plus the execution overlay | Also dispatch to the site runner, monitor, cancel and recover runs |
| legacy | Base stack with SIBYL_EXECUTION_MODE=legacy | Keep existing direct HADES clients during migration |

Existing standalone installations that rely on direct HADES submission should explicitly set legacy **before** upgrading. The base stack applies additive metadata and execution migrations on startup. Back up the configuration database, study files and volumes first. Keep the execution schema out of GraphQL. New submissions require an authenticated user. Use a trusted gateway that replaces client identity headers. Never expose the Prefect API or worker credentials to the browser. The standalone configuration assumes one trusted site per Prefect server.

### Manual study

Export the study package from Strategus. Review the specification, dependencies and local disclosure rules. Follow the [CLI and RStudio instructions](cli/README.md) to validate, run and check the results in the [prepared runtime](environments/README.md). Return the full results package to the same revision in Studies. A checksum establishes integrity only. Legacy viewer files have unverified provenance. Browser package limits are 64 MiB for study export and 256 MiB for result import.

Notebook users can call export_study_json(spec) to save a specification and import it into Strategus for packaging. To submit a managed notebook study, supply create_options(source_token_study_code="site") and a stable idempotency_key when retrying the same cell. The site controls execution settings. Existing D2E notebook hosts without this capability retain their original jobplugins endpoint.

### Self-hosted worker

1. Follow the repository's Trex build instructions, including GitHub Packages access. Build the runner from the repository root.
2. Put a trusted copy of [site.example.json](cli/site.example.json) at execution-site/site/site.json. The file stem and datasetId must match. Set the real JDBC URL on the private network and put the verified driver at execution-site/site/postgresql.jar. Replace the digest placeholder. Grant read access to uid 10001. Put CDM_USER and CDM_PASSWORD in execution-site/study.env via a local secret manager. This directory is excluded from Git and Docker build contexts. Do not use the shared Trex secrets directory.
3. Configure SIBYL_SITE_ID and SIBYL_DATASETS using the [site allowlist](../plugins/execution-api/README.md). Use a dedicated database role with access restricted to approved datasets. Only authorize trusted study authors. A study can generate SQL. Archive validation cannot prove that SQL is safe.
4. Start the overlay. The deployment sibyl-study/execute should become READY. Prefect uses a private persistent SQLite database. Run one server and one study worker for this configuration. Results and the application ledger survive worker restart.

```sh
docker build -t sibyl-runner:local -f execution/docker/Dockerfile .
docker compose -f docker-compose.yml -f docker-compose.execution.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.execution.yml logs study-worker
```

If a worker is unavailable, export the study or retry after it recovers. A publication retry checks the same run's artifact. An analysis retry creates a linked attempt. Do not delete a pending run's files. Review any abandoned work schema against the run log before cleanup. Abrupt process loss may bypass R cleanup.

For Network, include --network in external runs to generate a compressed database. Require a local review before submission. Recovery after a successful upload checks the remote bytes and requires renewed approval. An interrupted upload with no successful PUT needs the original signed URL in the current page. See [Network](../plugins/network/README.md).

### Optional discovery

Use a separate read-only database login. Provide execution-site/discovery-site/site.json with the following structure. For Trex pgwire use dialect trex and cacheId for the database name. This route still needs live Trex verification.

```json
{
  "datasetId": "site",
  "discovery": {
    "enabled": true,
    "databaseCode": "research",
    "dialect": "postgresql",
    "host": "omop-db",
    "port": 5432,
    "databaseName": "omop",
    "schemaName": "cdm",
    "userEnv": "DISCOVERY_USER",
    "passwordEnv": "DISCOVERY_PASSWORD"
  }
}
```

Set DISCOVERY_USER, DISCOVERY_PASSWORD, TASK_API_BASE_URL (HTTPS only), TASK_API_USERNAME, TASK_API_PASSWORD, LOW_NUMBER_SUPPRESSION_THRESHOLD and ROUNDING_TARGET in execution-site/discovery.env. Site administrators must approve the destination and thresholds. Set SIBYL_DISCOVERY_ENABLED=true and SIBYL_DISCOVERY_ADMINS to the approved comma-separated user IDs. Start the overlay with --profile discovery before up. Each new dataset schedule starts paused. Enable it in Network only after confirming there is no existing consumer, including D2E.

Pause in Network before stopping the service. The worker rechecks the deployment before polling and submitting. Treat a pending delivery as uncertain. Confirm receipt with the Relay administrator before reconciling the local delivery ledger. Do not automatically replay it. Keep this volume and the Prefect database backed up together. Disable the profile and site flag when retiring the service.

## Compatibility and release

Use a separate read-only checkout of OHDSI/Data2Evidence containing the [pinned commit](NOTICE.md). Staging reads the shared adapter files directly from Git objects. The command names are derived from the scoped Sibyl package names. Test provisioning on an isolated studies queue with external deployment overrides. Verify the actual resolved digest before dispatch and check that a wrong cached digest fails. Do not register the candidate on the production queue.

```sh
python3 scripts/execution/check-upstream.py ../Data2Evidence develop
python3 execution/build/package.py --d2e ../Data2Evidence --output /tmp/flows
# Use the corresponding provisioned Python environment for each archive.
for file in /tmp/flows/*.tgz; do python3 execution/build/verify.py "$file"; done
```

The [release matrix](../docs/plans/sibyl-execution.md) requires independent evidence. Run python3 execution/build/release.py /private/evidence from the reviewed commit. The command verifies reports and emits a rollback manifest. The [gate test](tests/test_release.py) documents the directory format. Provide evidence.json with the candidate commit, D2E hash, approved platforms, named signoffs, immutable image references and file digests. Each platform supplies checks.json, a nonempty log per check and per-module reports for each runtime. Use synthetic membership only. Keep logs private and redact credentials. The tool checks consistency. Reviewers must authenticate reports, approvals and registry access independently.

Only after approval, publish the exact tested R archive and both scoped flow tarballs, promote the verified runner and worker image digests, and attach the manifest and compatibility report to the release. Test a fresh installation against published digests before considering D2E migration. Retain previous images, tarballs, database snapshots and deployment IDs. For rollback pause schedules, stop dispatch, reconcile in-flight work by ID, restore previous routing and pins, verify historical results and enable only the original schedules. Avoid deleting volumes or replaying completed jobs.

### Verification status

- Linux AMD64, PostgreSQL 17 and the extracted pinned runtime passed the synthetic 100-person Cohort Generator comparison in native R, CLI, the runner container, Prefect and both the upstream and staged kernel functions. Both generator R scripts returned all 100 expected members. The kernel test supplies trusted connection details directly. It does not exercise D2E identity services. DatabaseConnector emitted a Java library version warning during the kernel checks.
- Local Prefect and the API adapter passed duplicate dispatch, interrupted publication, cancellation before execution and Network conversion. The ledger used PGlite. The discovery test used the pinned Bunny child, PostgreSQL and a loopback Relay stub. Two deliveries produced one response. DuckDB availability and PostgreSQL demographic and generic distribution checks also passed.
- Browser tests used synthetic services. The packaged viewer test verifies the transport to the iframe. Full Shiny rendering, live Trex, Central/S3, D2E worker provisioning and rollback, crash recovery, supported scientific modules beyond this fixture, the complete Compose stack, ARM64 and independent signoff remain open gates.

### Private process worker archives

Run `python3 execution/build/package.py --worker --output dist --version 0.2.0`
from the repository root to write private, unscoped packages to `dist/worker/`.
This mode needs no D2E checkout. Install the base image's d2e-flow-client
wheel into the Python environment that imports the flow before running
`execution/build/verify.py`. Discovery uses the HADES parent interpreter for
database access and a separate Bunny child. Keep these archives out of npm.
The existing `--d2e` release path continues to bundle the shared utilities
for deployments that lack a wheel.
