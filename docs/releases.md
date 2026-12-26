# Releasing Sibyl

Push a version tag on the reviewed commit. For example, `v1.2.0-rc.1` publishes version `1.2.0-rc.1` to npm's `next` channel and creates a GitHub prerelease. The same applies to `-alpha.N` and `-beta.N`. A tag such as `v1.2.0` publishes to `latest` and creates a regular release. Use increasing versions. Treat release tags as immutable.

## Before the first tag

- Confirm the team controls the npm organization `@sibyl`. To use another scope, set the repository Actions variable `SIBYL_NPM_SCOPE` including the leading `@` before the first release.
- Put an npm token with public package creation and publishing rights for that scope in the GitHub environment `npm` as secret `NPMJS`. Ensure the token and organization allow unattended publishing. Restrict who can push `v*` tags and deploy to that environment.
- Grant this repository access to read Atlas UI on GitHub Packages and to create or update the GHCR packages below. Check their visibility after first publication. The workflow uses the repository token for GitHub operations.
- Review redistribution rights and the [execution validation and rollback procedure](../execution/README.md#compatibility-and-release). Tagging distributes software. It does not certify scientific equivalence or switch D2E deployments.

## Published packages

| npm name | Consumer |
| --- | --- |
| `@sibyl/studies` | Studies landing page |
| `@sibyl/strategus` | Study designer |
| `@sibyl/notebook` | Notebook editor plugin |
| `@sibyl/network` | Federated network studies |
| `@sibyl/results-viewer` | Results viewer with WebR runtime |
| `@sibyl/execution-api` | Standalone TREX execution service |
| `@sibyl/hades-flow` | Strategus and cohort generation |
| `@sibyl/cohort-discovery-flow` | Optional cohort discovery |

Copy each UI package's `dist/` into its existing SystemJS plugin directory. Keep the host's Vue import map. The bundled plugins require no GitHub Packages credentials at install time. For the execution API deploy the **contents of `plugin/`** to the TREX plugin directory. The inner manifest retains `@ohdsi/execution-api` for authentication and routing. Follow the [API configuration guide](../plugins/execution-api/README.md).

The npm flows use their unscoped package names in worker commands. Existing D2E builds that invoke `execution/build/package.py` without `--scope` keep their original names and commands. Changing D2E to consume npm releases requires updating its package pins and worker paths together.

## Images and recovery

The workflow stages Linux AMD64 images in GHCR by digest. After npm publishing succeeds it tags `ghcr.io/ohdsi/{sibyl,sibyl-pythia,sibyl-runner,sibyl-study,sibyl-discovery}` with the version without the leading `v`. The GitHub release includes the eight npm archives, `images.txt` with immutable references and `SHA256SUMS`.

Publishing across registries is not atomic. If publishing fails, rerun failed jobs on the original run to reuse the staged artifacts. Existing npm versions are skipped only when their SHA-512 integrity matches. A conflict requires investigation and a fresh version. Never move a published tag.

## Local checks

Run `BASELINE=/path/to/Data2Evidence node --test scripts/release/npm.test.mjs` with the commit in `execution/upstream.json` available locally. This exercises the real flow builder and fixture web assets without publishing. To check actual bundles, build the Dockerfile target `npm-assets` with the same GitHub secret as the image build and export it to a local directory. Run `GITHUB_REF_NAME=v1.2.0-rc.1 NPM_SCOPE=@sibyl node scripts/release/npm.mjs pack out /path/to/assets /path/to/Data2Evidence` using an empty output directory.
