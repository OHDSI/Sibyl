# Atlas UI in Sibyl

Use `@ohdsi/atlas-ui` for shared controls. Keep study logic, notebook execution and file handling in the consuming package. The shell lockfile sets the shared Atlas release. Update all UI manifests and lockfiles together when upgrading. Installing the apps requires read access to the OHDSI package on GitHub Packages.

| Task | Use | Verify |
| --- | --- | --- |
| Actions and menus | AtlasButton, AtlasIconButton, AtlasMenu | Label icon actions and check keyboard access and focus on close. |
| Forms | AtlasTextField, AtlasSelect, AtlasCheckbox, AtlasSwitch | Preserve model types, validation and disabled states. Use persistent hints where hiding help would shift a click target. |
| Lists of records | AtlasDataTable | Check pagination, row selection, empty results and sorting. |
| Modal workflows | AtlasDialog | Test cancel, confirmation and retry after a failed request. |
| Status and feedback | AtlasAlert, AtlasSnackbar, AtlasProgressCircular | Keep the error and recovery action visible together. |

Standalone apps use `buildVuetifyOptions()`, Vuetify styles and Atlas tokens. Embedded plugins inherit the host styles and should preserve supplied defaults. Use the shared [embedded header styles](embedded-header.css) and theme variables such as `var(--atlas-color-accent)` and `rgb(var(--v-theme-primary))`. Check both an isolated page and the mounted plugin when changing styles.

## Checks

Run from the repository root with Node 22.

```sh
npm ci --prefix scripts/atlas --ignore-scripts
node --test scripts/atlas/*.test.mjs
node scripts/check-no-raw-vuetify.mjs
```

The check parses Vue templates under each UI package's src and example/src directories. It rejects unapproved Vuetify and common native controls, competing libraries listed in the check, and mismatched Atlas releases. It reports literal colors in Vue styles for review. Counts describe static markup and exclude runtime-generated controls. Results Viewer participates in the audit. Its existing colors are deferred.

Review [the scoped exceptions](../../scripts/atlas/controls.mjs) before adding one. Record the exact file, control and reason. The remaining uses cover browser file selection, app layout, form validation, the settings drawer and tab panels, and an expansion transition. Keep specialized editors such as CodeMirror.

Prioritize a file input and a navigation drawer for discussion with Atlas3. A shared file input needs accessible activation, accepted types and repeat selection. A drawer needs focus restoration and keyboard dismissal. Evaluate a shared sidebar or split pane if additional apps need the same resizing and navigation behavior. Compose toolbars, empty states and errors from existing Atlas controls in the meantime.

## Visual review

The browser jobs upload `atlas-snapshots-*` artifacts for 14 days. Compare them manually with these synthetic examples. Check spacing, readable labels, clipping and the placement of recovery actions. The jobs assert interactions and do not gate on pixel differences.

| Shell settings | Studies | Strategus run dialog |
| --- | --- | --- |
| ![Environment settings](environment-dialog.png) | ![Study list](studies.png) | ![Run analysis](run-analysis.png) |
| **Network recovery** | **Central registration** | **Notebook menu** |
| ![Retry loading studies](network-recovery.png) | ![Register a site](register-site.png) | ![Choose cell type](cell-menu.png) |
