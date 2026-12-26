# Optional Pythia study assistant

## Packaged standalone deployment

Use the optional Compose file to build the Sibyl image with the Pythia parcel,
the matching compiled agent, the Sibyl skill pack and an agent-capable TREX version. The normal
Compose file keeps its existing runtime and does not fetch Pythia. BuildKit
checks the Pythia source archive against the SHA-256 in the Dockerfile.

The optional image installs `@ohdsi/sibyl-skills` from `plugins/sibyl-skills`.
TREX attaches the pack to the `pythia` agent. Verify the agent's
`/eve/v1/info` response lists `sibyl--study-design`, `sibyl--study-review`
and `sibyl--study-protocol` under `skills.static` before use. Skills are
loaded on demand and apply to the whole deployment. Keep this instance
separate from ATLAS-only deployments. Rebuild and restart after pack changes.
Review and protocol instructions are read-only. The editor still enforces
permissions, checks revisions and requires approval of staged changes.
A skill is never an authorization boundary.

From the repository root, use a secret manager or an untracked environment
file for the model provider key. Keep the ordinary Sibyl build prerequisites,
including the GitHub Packages token. For an OpenAI-compatible example set

```sh
export COMPOSE_FILE=docker-compose.yml:docker-compose.pythia.yml
export PYTHIA_MODEL=openai/your-model-id
# Supply OPENAI_API_KEY and NODE_AUTH_TOKEN in the calling environment.
docker compose build trex-data
docker compose up -d
```

The server and data node share the resulting image. Use the overlay for
every Compose command in this deployment. Set `OPENAI_BASE_URL` for a custom
OpenAI-compatible endpoint. For Bedrock set `PYTHIA_MODEL=bedrock/your-model-id`,
`AWS_BEARER_TOKEN_BEDROCK` and `AWS_REGION`. Only configure the chosen provider.
The server receives the provider environment. TREX can share provider settings
among agents on the same instance. Restrict access to the host and Docker
daemon, and do not log expanded Compose configuration.

The packaged assistant is available to signed-in users on this TREX instance.
Enable it only on a site where those users may use the model. The trusted
agent uses the native `/plugins/ohdsi/pythia/chat` mount. Patient lookup tools
are blocked in the package. Do not include identifiers in prompts or studies.
The assistant can inspect and propose edits to a study without an Atlas UI.
To search a shared cohort catalogue, expose your authenticated WebAPI under
`/WebAPI` on the browser origin and set `PYTHIA_WEBAPI_URL` to its trusted
server-side base URL. The overlay does not provision a WebAPI or a CDM.

Before using real data, verify that signed-out requests to the chat route are
denied. Sign in, choose **Design with Pythia** and ask for a synthetic incidence
study. Check rejection, approval, manual editing and export. Verify patient
lookups are denied. Back up the database and shared secrets before changing
TREX versions. To revert, stop the overlay without deleting volumes, restore
the pre-upgrade backup if migrations require it, unset `COMPOSE_FILE` and
start the ordinary stack with its original image. Keep any optional
single-node or site overrides consistent across both configurations.

For a packaging check without credentials or the R image, run

```sh
export PYTHIA_ASSETS="$(mktemp -d)"
docker buildx build --target pythia-assets --output "type=local,dest=$PYTHIA_ASSETS" .
node --test docker/pythia.test.mjs
```

## Manual standalone deployment

Deploy the complete Pythia `dist/` directory under `public/plugins/pythia-plugin/`.
Keep `index.system.js`, `style.css` and any lazy-loaded chunks together.
Use a Pythia release that accepts the
`chatEndpoint` parcel prop and supports the Sibyl study tools. Use a trusted,
same-origin deployment. The parcel runs with the signed-in user's privileges.

Expose an authenticated Pythia service at `/plugins/ohdsi/pythia/chat` or set a different
root-relative path in the manifest. Configure the service to verify tokens and
enforce access, including the intended roles. Review the service's model, data
handling and retention settings before enabling it. Keep model keys on the server.

Add the following object to the `plugins` array in `public/config/plugins.json`
and reload the shell.

```json
{
  "id": "pythia-plugin",
  "name": "Pythia",
  "version": "0.1.0",
  "entryPoint": "pythia-plugin/index.system.js",
  "menuItems": [],
  "fabMounts": [
    {
      "id": "pythia.fab",
      "label": "Study assistant",
      "icon": "mdi-chat-processing-outline",
      "position": "bottom-right"
    }
  ],
  "activationConditions": {
    "permission": "admin",
    "chatEndpoint": "/plugins/ohdsi/pythia/chat"
  }
}
```

The default permission is `admin`. To grant the ordinary trex user role access
use `"permission": "user"`. Sibyl checks the current profile through
`authContext.hasPermission`, where administrators have all permissions. The
button becomes available only with an active study editor. The parcel and
stylesheet load on the first explicit open. Route navigation cannot load the
parcel. A failed load offers a retry while the study remains editable.

The assistant can propose changes for review in the editor. Collapsing the panel
keeps the conversation open in the same study. Closing the study,
losing permission, session expiry or signing out closes the panel and revokes
its access to the live token. Remove the registration and reload to disable
the integration. The host sends no study details through the generic Atlas
cohort message bus. Review what is included in chat, attachments and tool
responses before sending them to an agent.

## Atlas3 and other external hosts

A host embedding the study editor directly should use its existing Pythia
parcel and overlay. Atlas3 already supports the `pythia.fab` mount. Configure
the bundle and authenticated chat endpoint on that host. Use its existing
authentication and permission policy to opt into study tools in the same
window as the editor. For example, run this on initial authorization and
whenever configuration, user or permissions change.

```js
function setStudyAssistantAccess(enabled) {
  window.__sibylPythiaEnabled = enabled === true
  window.dispatchEvent(new CustomEvent('sibyl:pythia-enabled', {
    detail: window.__sibylPythiaEnabled,
  }))
}

setStudyAssistantAccess(assistantConfigured && authContext.isAuthenticated &&
  authContext.hasPermission('study-assistant'))
```

Call `setStudyAssistantAccess(false)` on logout, before switching users, on
permission loss and on teardown. Provide a live `getToken` that returns no
token after revocation. The flag controls tool availability in the UI. The
service must authorize each request independently.

A mounted editor announces `sibyl:context` when its
`window.__pythiaClientTools.studySession` changes. Use that session to scope
the conversation. Preserve the registry when embedding multiple plugins.
Standalone Sibyl also listens for `window.dispatchEvent(new Event('sibyl:pythia-open'))`
to open the authorized study panel. An Atlas3 host can use its own overlay
control directly.

## Building a study

Choose **Design with Pythia** on a blank study or open the floating assistant
inside an existing design. For example, ask Pythia to find target and outcome
cohorts for an incidence study and propose 365 days of follow-up. Check the
cohort matches and assumptions. A proposal is a preview against a specific
draft revision. Review the field differences and remaining validation issues,
then select **Apply changes** or **Reject**. Undo is available until another
edit or a change of study. The normal Save, Export and Run controls remain
under your control.

The assistant can inspect the active panel, study design, validation and
export structure. Cohort search requires the authenticated WebAPI
`/WebAPI/cohortdefinition` list and detail routes. Only the editor resolves
expressions. Tool responses can include names, descriptions, cohort IDs,
concepts and design settings. Use non-identifying study text. Set
`PYTHIA_BLOCK_PATIENT_DATA=true` on the agent and restrict the service account
to the required capabilities.

The study registry publishes 12 tools through the v1 Pythia browser interface.
Read `sibyl_get_study` for a revision, then use `sibyl_validate_proposal` or
`sibyl_propose_changes` with the same revision and an operations array.
Both use the same [command schemas](../../strategus/src/commands/schema.ts).
For module changes, inspect `sibyl_get_module_schema` first. Arrays represent
the complete intended list. Keep unchanged entries. Presets apply only to
empty drafts. Imported raw settings and local model paths cannot be edited
through these commands. Configure a PLP validation model in the editor before
proposing changes to its validation design.

## Integration tests

The study browser suite exercises the authenticated shell and editor against
synthetic services. To include the real Pythia parcel, build the matching
OHDSI/Pythia checkout with `npm ci && npm run build`. With the Sibyl, Studies
and Strategus dependencies installed, run from `plugins/sibyl`:

```sh
PYTHIA_DIST=/absolute/path/to/Pythia/dist npx playwright test -c playwright.study.config.ts -g Pythia
```

This run serves the built parcel, checks the chat authorization header and
tool advertisement, and replays an agent response. It requires no model key.
Without the environment variable, the same test invokes the tool registry
directly.
