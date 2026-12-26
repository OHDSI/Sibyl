# Sibyl execution API

The Trex function is mounted at `/plugins/ohdsi/execution`. Require a trusted Trex session with an injected `x-user-id`. Do not expose a separate route that accepts this header directly from a caller. Keep the Prefect API on the private service network.

When installing from npm, deploy the contents of the package’s `plugin/` directory. Its inner manifest preserves the authenticated TREX route.

## Configuration

Apply `migrations/V1__run_ledger.sql` to the PostgreSQL database attached as `_config`. Keep the `execution` schema private. The service needs the PostgreSQL extension's `postgres_query` on the Trex memory connection. Run `npm ci && npm run test:mount` in this package. Deploy the bundled `dist/functions` as `functions` beside the manifest and migrations, as in the root Dockerfile. The `@ohdsi` package scope selects TREX authentication and the URL prefix. Share `SIBYL_RESULTS_DIR` with the worker, defaulting to `/data/sibyl/results`. The directory must be private and writable by the service.

`SIBYL_EXECUTION_MODE` defaults to `designer`. Managed submissions require `prefect`, an internal `PREFECT_API_URL` ending in `/api`, and a ready `sibyl-study/execute` deployment. Set `SIBYL_ENVIRONMENT_SHA256` to the lowercase SHA-256 of the worker's exact renv.lock bytes to run Network studies. Use `legacy` for an existing HADES host.

Set a stable `SIBYL_SITE_ID` and an explicit `SIBYL_DATASETS` JSON allowlist. The default list is empty. An example for a synthetic site follows.

```json
[{"id":"site","name":"Demo CDM","users":["analyst"],"studyIds":["trial"]}]
```

Omit `studyIds` to allow all studies for those users. An explicit `"*"` user grants that dataset to every authenticated user. The site and owner always come from the server and session. Recheck dataset access on subsequent reads and writes.

Discovery also requires `SIBYL_DISCOVERY_ENABLED=true` and a comma-separated list of user IDs in `SIBYL_DISCOVERY_ADMINS`. Create one paused interval deployment per approved dataset under `sibyl-discovery/{site}-{dataset}` with matching dataset_id, concurrency limit 1 and collision strategy CANCEL_NEW. The administrator can inspect schedules with GET `/discovery` or POST `/discovery/{dataset}/enable` and `/discovery/{dataset}/disable`. Disable pauses the schedule and requests cancellation of pending and running work.

## Recovery

The ledger reserves an owner-scoped request key before calling Prefect. Each run uses its UUID as a stable dispatch key. GET requests on the run or history reconcile incomplete runs on demand, including after restart. Prefect callbacks are not accepted. A failed analysis gets one linked retry per attempt. A failed publication retries verification on the original run. Logs expose lifecycle transitions only. Result downloads recheck the stored checksum. Imported packages have integrity checks only and do not establish who executed a study.

## Tests

Use Node 22.14+ and run `npm ci && npm test` to execute the PostgreSQL migration and SQL through PGlite and test the Prefect adapter. The live check runs a real analysis. Use a disposable synthetic site, its existing Prefect worker, a local study ZIP and access to that worker's result directory.

```sh
PREFECT_API_URL=http://localhost:4200/api \
SIBYL_TEST_STUDY=/tmp/study.zip SIBYL_TEST_DATASET=site \
SIBYL_RESULTS_DIR=/data/sibyl/results npm run test:prefect
```

Add `SIBYL_TEST_NETWORK=true` to require a Central-compatible compressed database. The test withholds access to the new result on first publication and retries against the same flow. It leaves the synthetic result in the configured directory.
