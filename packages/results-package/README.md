# Result package v1

[SibylRunner](../../execution/SibylRunner/R/results.R) writes and checks the [shared contract](../execution-contracts/README.md). [readResults](../study-package/src/index.ts) returns the payload for the browser. A result ZIP contains manifest.json, execution.json, validation.json and exactly one of the following payload forms.

- Module CSV exports under results/ModuleName/ and optional DatabaseMetaData tables
- A viewer archive at results/results.zip
- A gzip-compressed DuckDB file at results/results.db.gz

Use the original study ZIP when validating. The validator compares file inventories and SHA-256 digests, study identity, specification, environment, run metadata, timestamps, module completeness, completion status and payload structure. Packages are bounded to 256 MiB and 4,096 entries. CSV publication excludes local logs. No uploaded database is attached or queried by the validator. Binary validation checks format headers and cannot establish scientific content. Only open trusted results.

For a trusted export accompanied by its original execution.json, place only the results payload in a directory and run the following commands. Legacy D2E ZIPs and Network databases without execution evidence remain unverified. Do not invent missing provenance.

```sh
sibyl-runner package-results study.zip --execution execution.json --results tables --output packaged.zip
sibyl-runner validate-results packaged.zip --study study.zip
```

## Test both formats

From the repository root, after the [synthetic run](../../execution/environments/README.md), run the following with the provisioned Python, Node 24 and the Results Viewer dependencies installed. Use a fresh output directory.

```sh
python3 packages/results-package/test_roundtrip.py study.zip native.zip wrapped
npm --prefix plugins/results-viewer run build:pkg
node packages/results-package/check-viewer.mjs plugins/results-viewer/dist native.zip wrapped/*.zip
```

The fixtures are test-only. Python wraps the repository OHDSI report ZIP and a real DuckDB created from synthetic data, verifies byte preservation, and checks rejection of bare legacy inputs. Chromium mounts the compiled viewer, reads the returned payload from IndexedDB and checks the CSV and database messages reaching the iframe. Set PLAYWRIGHT_CHROMIUM_PATH for an existing Chromium executable. This transport check does not start the WebR/Shiny runtime or submit data.
