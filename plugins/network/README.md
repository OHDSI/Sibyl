# Network site plugin

The Vue single-spa plugin uses the host session and the same-origin Network proxy. The proxy holds Central machine credentials. Standalone defaults to `/plugins/network-api`. Embedded deployments can override `window.__networkPluginConfig.proxyUrl` or `VITE_PROXY_URL`.

## Study exchange

The host execution API advertises designer, Prefect or legacy mode. A missing capability route (HTTP 404) preserves the legacy HADES workflow. Other connection errors leave manual ZIP exchange available.

Choose a study and download its ZIP. Configure the local data source outside the package and run the following command with the pinned Sibyl runner.

```sh
sibyl-runner run study.zip --config site.yml --network --output results.zip
```

Alternatively, start a Prefect run on an authorized dataset with a matching worker lockfile. Refresh to see the run status. A completed managed run can be reviewed directly. Manual results use **Validate ZIP**. The browser checks the current revision and environment, archive checksums, completed modules and compressed database header. These checks cannot establish origin or disclosure safety.

Use **Inspect database** to download the exact results.db.gz for local review. Approve only after reviewing disclosure risk. Only the database payload is uploaded. Retry on the same page to reuse the reservation after an interrupted upload. Once the upload succeeds, the tab keeps only the site ID and version under an owner-, site- and artifact-specific key in session storage. After reload, validate and review the same result again. The plugin checks the uploaded bytes before resuming completion. Signed URLs live only in memory. A reload before upload succeeds or an expired upload URL may require a fresh reservation.

Discovery controls appear under Configuration for authorized administrators. Check the site's Relay and disclosure policy before enabling a dataset. See the [execution API settings](../execution-api/README.md).

## Development

Run `npm ci` and `npm run dev` for the standalone harness. `npm run build` writes the embedded plugin into the Sibyl host. `npm run build:pkg` writes a standalone package in dist. Run `npm run typecheck`, `npm run test:coverage` and `npm run test:e2e` for the Network checks.
