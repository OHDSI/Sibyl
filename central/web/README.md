# Coordination-Center UI — deploy

The web app uses the same `@ohdsi/atlas-ui` package as the Sibyl shell. The
local `.npmrc` routes the OHDSI scope to GitHub Packages. Before installing
dependencies, authenticate with an account that can read the package
(`read:packages`). Keep the token in your user-level npm config.

```sh
npm login --scope=@ohdsi --registry=https://npm.pkg.github.com --auth-type=legacy
npm ci --prefix central/shared
npm ci --prefix central/web
```

1. Build the API + infra: `cd central && sam build && sam deploy --guided`
2. Note the stack outputs: `ApiUrl`, `CognitoDomain`, `CoordinationCenterClientId`, `WebUrl`,
   `WebBucketName`.
3. Add `${WebUrl}/callback` to the `CoordinationCenterClient` `CallbackURLs` (edit
   `template.yaml` and redeploy, or set via the Cognito console).
4. Build the UI with runtime config:
   ```
   cd central/web
   VITE_API_URL=<ApiUrl> \
   VITE_COGNITO_DOMAIN=<CognitoDomain> \
   VITE_COGNITO_CLIENT_ID=<CoordinationCenterClientId> \
   VITE_REDIRECT_URI=<WebUrl>/callback \
   npm run build
   ```
5. Upload: `aws s3 sync dist/ s3://<WebBucketName>/ --delete`
6. Invalidate CloudFront if needed: `aws cloudfront create-invalidation --distribution-id <id> --paths '/*'`

> **Note:** the SAM template does not auto-upload `central/web/dist` (SAM doesn't bundle static
> sites). The `aws s3 sync` step (or a CI job) publishes the build. The `CognitoDomain` output and
> `AWS::Cognito::UserPoolDomain` resource already exist in `central/template.yaml` (added by the
> Central Serverless API plan).

## e2e tests (Playwright)

`npm run test:e2e` runs Chromium against the production build via `npm run preview`.
The tests use simulated API responses to check signed-out routing, one-time
registration credentials, study uploads, publication, and submission downloads.
If your OS can't download Playwright's managed browser, point Playwright at a system/cached
Chromium as documented in `plugins/sibyl/README.md`:

    PLAYWRIGHT_CHROMIUM_PATH=/path/to/chrome npm run test:e2e
