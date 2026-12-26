# Sibyl study execution and Cohort Discovery migration

**Status — candidate implementation under verification.** See the [operator guide and evidence gaps](../../execution/README.md). No cutover has been authorized. Work items S01–S28 happen entirely in Sibyl. D01–D03 start only after Sibyl publishes a verified release. Until then D2E remains the reference implementation and continues serving existing users.

**First milestone.** A researcher exports a study from Sibyl, runs it outside the application on synthetic OMOP data and imports the results into the correct study revision. No D2E, Prefect, Relay or live network connection is required for this test once the environment is installed.

**Second milestone.** The same study runs through a self-hosted Prefect deployment. The manual and managed runs produce equivalent results. A separately enabled discovery agent can answer a synthetic Relay task against a local dataset.

**Final milestone.** An unchanged D2E client can use the released Sibyl flows. D2E can switch back to its previous deployment without losing access to historical runs. Remove duplicate code in a later change.

## Product decisions

| Capability | Designer, the standalone default | Managed execution |
| --- | --- | --- |
| Design, save, validate, export, import, view results | Available | Available |
| Manual RStudio, CLI and container tools | Run outside Sibyl | Also available |
| Server-side study execution | Disabled | Prefect using the shared runner |
| Interactive browser notebook cells | Independent setting | Independent setting |
| Network study participation | Download and reviewed manual submission | Also run locally through Prefect |
| Federated Cohort Discovery | No polling service | Optional, off until a site opts in |

Proposed setting `SIBYL_EXECUTION_MODE=designer|prefect`. A server capability endpoint controls what the UI shows. Enforce the same permissions and mode in the API. An unavailable worker must show an actionable error and allow export. Never silently switch execution engine. Existing deployments retain their current behavior through an explicit compatibility configuration until their migration is verified. D2E can keep its own gateway and Prefect installation.

Cohort Discovery polls an external Hutch Relay for feasibility tasks. Cohort Generator builds cohorts. They have different purposes and release gates. Building a new Relay coordinator or a network-wide query designer is outside this migration.

## Baseline and ownership

Reference snapshots are [Sibyl 01b37de](https://github.com/OHDSI/Sibyl/tree/01b37dee243829da7f10758852f8e57a05dd8118) and [D2E 98127fc](https://github.com/OHDSI/Data2Evidence/tree/98127fca2065dfb2ed896fef3440d34403c2a922). D2E's Atlas plugin currently pins Sibyl at `0ff016e`. Test the pinned client and the candidate client separately. Preserve the other React notebook pin and separately packaged Results Viewer unless a compatibility test requires an explicit change.

Paths on the left below are relative to D2E. Destinations are proposed Sibyl paths unless marked retained. Preserve licenses, notices, source commit and original path for every import. Inventory third-party redistribution rights before publishing images or drivers.

| Source | Destination and boundary |
| --- | --- |
| [HADES](https://github.com/OHDSI/Data2Evidence/tree/98127fc/plugins/flows/hades) `strategus_plugin/{flow.py,nodes.py,flowutils.py,hooks.py,custom_types.py,result_naming.py,patch_treatment_patterns.R,tests/}` | `execution/hades/strategus_plugin/` initially. Extract execution into `execution/SibylRunner/R/`. Keep graph conversion behind the existing entry point. |
| `plugins/flows/hades/{pyproject.toml,pixi.lock,renv.lock,renv.aarch64.lock,setup_r.sh,rprofile_java.R}` | `execution/hades/`. Preserve the baseline before any upgrades. |
| `plugins/flows/hades/cohort_generator_plugin/` | Preserve the existing deployment in the compatibility package. Keep D2E registration and Analytics service calls behind its adapter. Require independent consumer tests before retiring the original. |
| [Discovery](https://github.com/OHDSI/Data2Evidence/tree/98127fc/plugins/flows/cohort_discovery) including Bunny configuration, child process, types, tests and both Pixi environments | `execution/cohort_discovery/`. Keep a separate flow package and optional dependency set. |
| `plugins/flows/_shared_flow_utils/{dao,api,logger}/` | Define narrow interfaces in `execution/core/`. Use optional `execution/adapters/d2e/` for D2E integration. Leave generic utilities owned by D2E. |
| [Flow staging](https://github.com/OHDSI/Data2Evidence/blob/98127fc/plugins/flows/build/stage_package.sh) and [worker launcher](https://github.com/OHDSI/Data2Evidence/blob/98127fc/services/alp-dataflow-gen-worker/run-flow.sh) | Match the tarball layout in `execution/build/`. D2E retains its generic process worker, cache, queue, deployment registration and infrastructure. |
| `plugins/functions/jobplugins/`, `plugins/functions/strategus-analysis/`, Portal, identity, dataset and storage services | Retained by D2E. Test their contracts from Sibyl. Use Trex and filesystem storage by default in standalone. |

## Contracts to freeze before implementation

1. **Study package v1.** ZIP with `manifest.json`, `specification/strategus.json`, referenced cohort and concept definitions, `environment/renv.lock`, a settings template and instructions. Record stable study ID, immutable revision, specification digest, format version, artifact digests and required runner/environment versions. Resolve dependencies or report missing references before export. Keep credentials, site configuration and patient data out. Never execute code from an imported ZIP automatically.
2. **Execution request.** Reference the immutable revision, dataset alias, environment digest, settings and a caller-scoped idempotency key. Resolve trusted database and work schema settings on the server or local machine. Pass connection objects to the runner in memory. Never include credentials in a flow parameter, archive, log or browser response.
3. **Results package v1.** Keep the existing viewer-compatible payload intact. Store a sidecar with study revision, run ID, engine, actual package versions, dataset alias, timestamps, module outcomes, validation status and checksums. Preserve D2E's existing ZIP root and multipart fields `file`, `name`, `metadata` at its adapter. Support legacy ZIP and compressed database inputs through explicit import with unverified provenance. Maintain the Network `results.db.gz` contract. Never treat an imported result as permission to publish.
4. **Execution API.** Under `/execution`, provide GET `/capabilities`, GET/POST `/runs`, GET `/runs/{id}`, `/logs`, `/results`, POST `/cancel`, `/retry` and `/results/import`. Scope reads and writes to the authorized site, study and dataset. Duplicate requests return the original run. Retry creates a linked attempt. Persist external IDs, timestamps and failure stage. Distinguish queued, running, cancelling, cancelled, failed, publishing and completed. Allow publishing to resume without rerunning the analysis. Mark external imports as imported, with verification tracked separately.
5. **D2E compatibility.** Preserve the `studies` queue, `strategus_plugin(json_graph, options)`, `cohort_generator_plugin(options)` and `cohort_discovery_plugin(options)` entry points. Keep the existing kernel endpoint `/jobplugins/prefect/jupyter-kernel/flow-run/strategus` and `flowrunId` response. Cover kernel, graph, drop-results and upload-results-from-storage modes. Keep administrative operations confined to authorized D2E adapters. Do not assume pending D2E status/cancellation routes are installed.
6. **Discovery.** Keep `datasetId`, `databaseCode`, `schemaName` and optional `cacheId`. Resolve the Trex routing database or PostgreSQL database explicitly. Keep Relay credentials local. Apply the site's suppression and rounding policy before outbound delivery. Preserve Relay protocol and artifact shape while limiting retained data to approved fields.

## Delivery backlog

Each row is a proposed PR against `develop`. Use `p-hoffmann/<slug>`. Record the PR link, tested commit and evidence in this table when complete. Dependencies are minimum merge prerequisites. Parallel work may start from agreed fixtures. Keep generated dependency upgrades separate from source imports.

### Foundation and independent workstreams

| ID and branch slug | Needs | Scope and acceptance test |
| --- | --- | --- |
| S01 · execution-baseline | — | Add `execution/upstream.json` and `scripts/execution/check-upstream.py`. Record source SHAs, hashes, entry points, licenses and consumers. A simulated upstream edit must appear in a read-only drift report. |
| S02 · execution-reference-tests | S01 | Add `execution/tests/reference/` with synthetic OMOP setup, pinned D2E inputs, outputs and comparison rules. Capture actual baseline runs for kernel, graph, cohort generation and discovery. A modified cohort member or effect estimate must fail comparison. |
| S03 · execution-contracts | S01 | Define JSON schemas in `packages/execution-contracts/` and shared fixtures for R, Python and TypeScript. Test unsupported versions, missing files, checksum mismatches and legacy D2E requests. |
| S04 · safe-study-roundtrip | S01 | Update `plugins/strategus/src/services/{SpecDeserializer,SpecSerializer}.ts`. Stage imports before changing the editor. Preserve custom modules, ordering, provenance and explicit false settings. Invalid JSON objects leave drafts intact. |
| S05 · study-save-integrity | S04 | Update `useStudiesStore.ts`, `SidebarActions.vue` and `SidebarNav.vue`. Verify returned rows, track changes and retain failed saves and failed legacy migrations. Reproduce null update, failed Back and interrupted reload in browser tests. |
| S06 · execution-providers | S03 | Implement `execution/core/providers.py` and Trex, PostgreSQL and local storage adapters. Use server-managed aliases and scoped credentials. Test unavailable datasets and wrong-site access. Run with D2E packages absent. |
| S07 · study-package | S03, S05 | Add `packages/study-package/` and connect Strategus export and Studies import. Create immutable revisions and detect concurrent edits. Verify ZIP round trip, unresolved cohorts, path traversal, duplicate entries and decompression limits. |

### Cohort Discovery and HADES

| ID and branch slug | Needs | Scope and acceptance test |
| --- | --- | --- |
| S08 · discovery-source | S01 | Import the pinned discovery group and tests. Preserve Bunny's pinned revision, isolated Python 3.13 child and Python 3.12 parent. Validate package entry point and original tests before refactoring. |
| S09 · discovery-providers | S06, S08 | Replace the direct DBDao lookup in `cohort_discovery_plugin/flow.py` with provider injection. Run the same stub Relay tasks against PostgreSQL and Trex. Verify routing, empty poll and unavailable database. |
| S10 · discovery-policy | S02, S09 | Exercise availability and distribution tasks with synthetic small cells, rounding boundaries, timeouts and duplicate delivery. Require explicit site enablement. Test that failed policy checks send nothing and that logs exclude raw responses. |
| S11 · hades-source | S01 | Stage HADES and Cohort Generator with lockfiles, patches and tests. Confirm both entry points resolve inside the packed artifact. Preserve graph support. Verify the TreatmentPatterns patch loads relative to its installed module. |
| S12 · scientific-runner | S02, S06, S11 | Extract the kernel path from `nodes.py` into `execution/SibylRunner/R/`. Reuse DatabaseConnector, ParallelLogger and Strategus. Test isolated work schemas, explicit settings, module failures and reference outputs with R CMD check and real R execution. |
| S13 · execution-environments | S11 | Build pinned runner dependencies under `execution/environments/`. Compare actual R, Java, driver and package versions on AMD64 and ARM64. Reject incompatible requested environments. Test without runtime downloads. |
| S14 · result-packages | S03, S12 | Add `packages/results-package/` and runner packaging functions. Validate output completeness, sidecar and module statuses. Open a real fixture in the packaged Results Viewer. Verify legacy D2E and Network formats independently. |

### Manual execution, managed execution and the application

| ID and branch slug | Needs | Scope and acceptance test |
| --- | --- | --- |
| S15 · manual-study-tools | S07, S13, S14 | Ship RStudio templates and `execution/cli/sibyl-runner` with validate, check-environment, run, package-results and validate-results. All call the same R package. Execute on an offline machine with a prepared environment. No Prefect or D2E imports. |
| S16 · runner-container | S15 | Add `execution/docker/Dockerfile`. Accept read-only study and site configuration mounts plus a writable output directory. Verify no secrets in layers or output. Compare with native R on the same synthetic CDM. |
| S17 · external-execution-ui | S15 | Add designer mode in `plugins/sibyl/` and an Atlas wizard in `plugins/strategus/src/components/RunAnalysisDialog.vue`. Offer RStudio, CLI and Docker instructions. Import results through `plugins/studies/src/views/ResultsTab.vue`. Test wrong revision, repeat import and offline return. This completes the first milestone after S16. |
| S18 · prefect-study-flow | S12, S13, S14 | Make `execution/hades/strategus_plugin/flow.py` invoke SibylRunner. Propagate cancellation to R and clean only run-owned resources. Test queued cancellation, interrupted execution and upload-only retry. Preserve graph conversion separately. |
| S19 · execution-api | S06, S07, S18 | Implement `plugins/execution-api/` with its own versioned migrations and a durable run ledger. Recover after restart and reconcile Prefect state. Test concurrent duplicate submits, stale callbacks and unauthorized access. Disable managed submissions in designer mode. |
| S20 · standalone-prefect | S10, S16, S19 | Add `docker-compose.execution.yml`, isolated Prefect database, worker and optional discovery schedule. Test clean startup, worker loss, persistence and restart. Test designer startup without any of these services. No Relay polling by default. |
| S21 · study-executions | S17, S20 | Add `plugins/studies/src/views/ExecutionsTab.vue` and shared client. Retain job ID from SidebarActions, show progress, logs, cancel, retry and results. Test navigation, reload and direct links. Keep previous runs readable. |
| S22 · notebook-execution | S19, S20 | Update `plugins/notebook-plugin/src/kernels/rD2E.R` and host configuration. Route managed runs by explicit capabilities. Preserve existing D2E endpoint, interactive kernels and manual JSON export. Test long sessions and missing backend support. |
| S23 · network-execution | S17, S20 | Update `plugins/network/src/store/useNetworkStore.ts` and execute/submit views. Support manual download, validated return and managed execution. Verify environment match, local disclosure review, resumable uploads and a single completed submission after retries. |
| S24 · discovery-operations | S10, S20 | Add site-level discovery controls in `plugins/network/`. Show enabled dataset, last poll, task status and sanitized errors. Verify opt-out stops scheduling, cross-site separation and one active consumer per dataset. |

### Compatibility, evidence and release

| ID and branch slug | Needs | Scope and acceptance test |
| --- | --- | --- |
| S25 · d2e-compatibility | S10, S11, S18 | Implement optional `execution/adapters/d2e/` bridges for DBDao, WebAPI, portal, job identity, results and analytics. Replay legacy graph, kernel, generator, discovery and admin requests. Test long queues, late upload and unavailable credentials. |
| S26 · flow-artifacts | S16, S25 | Create `execution/build/` and CI packaging for two flow tarballs, runner image and R package. Verify staged entry points, package-relative assets, lockfiles, digests and manifests in a clean worker. Validate both cached and freshly provisioned runs. |
| S27 · execution-parity | S02, S21, S22, S23, S24, S26 | Run the release matrix below from Sibyl CI. Run candidate artifacts in an isolated D2E test stack using external overrides, synthetic inputs and a dedicated queue. Record image and artifact digests, test reports and rollback rehearsal. No D2E branch changes. |
| S28 · execution-release | S27 | Publish approved immutable releases, compatibility matrix, operator guide, migration instructions and rollback manifest. Verify a fresh install from the published digests. Document how existing standalone users retain or switch their current execution path. |

### Final D2E adoption only

| ID and branch slug | Needs | Scope and acceptance test |
| --- | --- | --- |
| D01 · consume-sibyl-flows | S28 | In D2E, register the pinned packages alongside the existing deployments. Update worker staging, plugin manifests, CI inputs and Compose/Helm configuration. Keep schedules off for the candidate. Verify installed digests, legacy requests and old-client compatibility. |
| D02 · switch-study-execution | D01 | Route one consenting test site and dataset first. Update the Atlas submodule separately from the flow switch if needed. Drain in-flight work on its original version. Transfer schedules once, verify results and rollback, then expand to remaining sites. |
| D03 · retire-duplicate-flows | D02 | Separate cleanup PR after the observation window. Remove only replaced sources, build inputs and tests whose replacements are active. Check all graph and cohort consumers, preserve generic workers, shared utilities and historical results. Keep the last working release deployable. |

## Parallel work and review

- **Start with S01.** Agree on the source map, consumer inventory and test data before accepting reference outputs.
- **Then run five independent lanes.** S02 reference runs, S03 contracts, S04–S05 study safety, S08 discovery import and S11 HADES import. Keep imports mechanical. Review behavior changes separately.
- **After S03**, build provider adapters and archive validation in parallel. Discovery is the first proof that D2E can be absent. Start S13 as soon as S11 lands.
- **After S14**, manual tooling and managed execution can advance independently. Finish the manual milestone before promoting Prefect to a supported release. S25 and S26 may progress alongside application work.
- **Coordinate shared files.** One owner integrates Compose, CI, manifests and the Studies navigation. Use independent fixtures per lane. Update upstream hashes only after reviewing drift. Never merge on passing unit tests alone when an integration gate applies.

## Release matrix and evidence

Use one synthetic OMOP snapshot with known cohort members, a fixed time zone, fixed seeds where supported and versioned settings. S02 must record baseline values and tolerances before evaluating candidate results. Preserve failures as evidence. Do not use patient records or production Relay endpoints for CI.

| Gate | Required evidence |
| --- | --- |
| Scientific parity | Run Cohort Diagnostics, Incidence and CohortMethod plus representative SCCS, PLP and TreatmentPatterns fixtures. Compare sorted membership and integer counts exactly. For deterministic estimates start with absolute error ≤ 1e-8 plus relative error ≤ 1e-6 times the reference magnitude. Document and approve module-specific tolerances before testing. Compare missing values, suppression and failed-module status explicitly. |
| Cross-runtime | Run the same frozen study in native R, CLI/container, standalone Prefect and the D2E kernel path. Record package versions, actual resolved artifact digest, study revision and output comparison. Check graph-only analysis types against their original graph baselines. |
| Isolation | Install designer mode with no D2E or Prefect services. Run managed mode with D2E endpoints unavailable. Confirm neither requires D2E Python imports. Exercise PostgreSQL and Trex separately, including two simultaneous studies on one CDM. |
| Host compatibility | In a disposable D2E deployment replay the pinned notebook client and the candidate. Run the existing Strategus integration test, packaged viewer, graph fixtures, cohort generation and storage reimport. Verify jobs waiting over five minutes, token renewal and result retrieval by a non-admin owner. |
| Reliability | Stop a worker during execution and during publication. Simulate duplicate dispatch, stale callbacks, missing artifact, wrong cached version, disk exhaustion and invalid result ZIP. Verify one logical run, explicit failure state and no duplicate publication. |
| Disclosure and discovery | Verify boundary counts below, at and above site thresholds, rounding, disallowed output files and log redaction. Replay Relay tasks and interrupted delivery against a stub. Validate submission approval separately from scheduled discovery policy. |
| Distribution | Build on supported Linux architectures, inspect tarballs and image contents, test restore from a clean cache and confirm offline execution with preinstalled dependencies. A platform that has not passed must be marked unsupported for that release. |

Record the release matrix under `execution/evidence/<release>/` with source SHAs, dataset fixture version, sanitized reports, artifact digests, known differences and approvers. A skipped required test is an open gate. A change in scientific behavior needs explicit adjudication. Do not silently normalize a baseline defect.

## Cutover and rollback

**Before D01**, compare the pinned source inventory with current D2E. Reconcile new fixes, including status and cancellation APIs. Confirm the old launcher can select the exact candidate artifact. If it can silently select a different cached build, fail the compatibility gate and add a verified deployment check before enabling traffic. Keep both artifacts available.

**At D02**, record the current deployment IDs, images, schedules, active runs and result counts. Block expansion on unexplained scientific differences, missing results, duplicate submissions, permission regressions or an unverified runtime. Pause dispatch, restore previous pins and routing, reconcile in-flight IDs and resume only the original schedules. Never automatically replay a completed study or a submitted Relay task. Keep migrations additive and results readable by both releases.

**Suggested cleanup gate for D03** is one full release cycle with at least one successful representative run per supported workflow, no unresolved parity failures and a successful rollback rehearsal. Require D2E maintainer approval. If any consumer remains, retain that implementation until its own gate passes. Retire Sibyl's direct HADES path through a separate Sibyl PR after its standalone consumers have migrated.

## Decisions to close during implementation

| When | Decision | Proposed default |
| --- | --- | --- |
| S01 | Which graph and Cohort Generator clients must remain compatible? | Preserve both existing entry points until the inventory proves otherwise. |
| S03 | Who owns package names and compatibility versions? | Sibyl publishes versioned schemas, an R package, a runner image and separate HADES and discovery flow packages. Verify registry permissions and Trex command names before release. |
| S06 | Which services resolve credentials and policy? | Standalone site configuration references local secrets. D2E delegates to its authorized dataset and identity services. No D2E dependency in the core. |
| S10 | Who approves automated disclosure? | Discovery disabled until the site administrator explicitly configures its policy and Relay destination. Network study results retain a separate local review. |
| S27 | Which environments and statistical differences are supported? | Scientific maintainers sign off the fixture-specific thresholds, architecture matrix and deviations. Unverified combinations stay disabled. |
