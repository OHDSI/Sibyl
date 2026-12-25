# Optional Pythia study assistant

## Standalone Sibyl

Deploy the complete Pythia `dist/` directory under `public/plugins/pythia-plugin/`.
Keep `index.system.js`, `style.css` and any lazy-loaded chunks together.
Use a Pythia release that accepts the
`chatEndpoint` parcel prop and supports the Sibyl study tools. Use a trusted,
same-origin deployment. The parcel runs with the signed-in user's privileges.

Expose an authenticated Pythia service at `/trex/pythia/chat` or set a different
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
    "chatEndpoint": "/trex/pythia/chat"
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
