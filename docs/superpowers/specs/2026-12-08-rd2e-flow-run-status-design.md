# rD2E: check and cancel a Strategus flow run from the notebook (issue #3722)

## Context

`run_strategus_flow()` starts a Prefect flow run and returns its id. After that, a
non-admin user has no way to see what happened: the Jobs page and every flow-run
read/cancel route need `ALP_SYSTEM_ADMIN`. Issue OHDSI/Data2Evidence#3722 asks for
rD2E helpers so a researcher can follow the run from the notebook.

Findings that shape the design:

- Backend `jobplugins` already has `GET /jobplugins/prefect/flow-run/:id/state` and
  `POST .../cancellation`, but the gateway scope rule
  `^/jobplugins/prefect/flow-run/(.*)` (first match wins) locks them to admins. They
  also return the raw Prefect object (with all parameters) and have no checks.
- The start route `POST /jobplugins/prefect/jupyter-kernel/flow-run/strategus` is the
  only one a `STUDY_WRITE_DQD_RESEARCHER` can call (scope `rD2E.jupyter.kernel.flowRun.add`).
- rD2E is plain R in `plugins/notebook-plugin/src/kernels/rD2E.R`, using sync XHR
  wrappers `.rD2E_GET` / `.rD2E_POST`. Exported names must be listed by hand in
  `RD2E_FUNCTIONS` in `rD2EBootstrap.ts`.

## Decisions (from the Q&A)

| Topic | Decision |
|---|---|
| Helpers in this task | status and cancel |
| Logs | design only (below), built in a later task; `tail` parameter, default 50 |
| Wait helper, list runs | left out |
| Backend shape | new routes next to the start route, admin routes untouched |
| Access | role only: `STUDY_WRITE_DQD_RESEARCHER` (admins pass anyway). No dataset check |
| Run types | Strategus kernel runs only; anything else answers 404 |
| Status content | state + times, trimmed; no run parameters |
| Cancel on finished run | refuse with 409 and a clear message |
| R names | `get_strategus_flow_status`, `cancel_strategus_flow` (later `get_strategus_flow_logs`) |
| R input | id string, or the list returned by `run_strategus_flow` |
| Completed run | print a hint to use `list_results()`, only when state is COMPLETED and `list_results` exists |
| Repos | PR 1 in Data2Evidence (backend), PR 2 in trex-notebook. Old `webr-notebook` copy not touched |
| Branches | new worktree from latest `origin/develop` in each repo |

## Part 1: Backend (Data2Evidence, `plugins/functions`)

### API contract

`GET /jobplugins/prefect/jupyter-kernel/flow-run/:id/status`

```json
{
  "flowRunId": "uuid",
  "name": "prefect run name",
  "state": "RUNNING",
  "stateName": "Running",
  "message": "state message or null",
  "createdAt": "ISO time",
  "startTime": "ISO time or null",
  "endTime": "ISO time or null",
  "durationSeconds": 123.4
}
```

`state` is Prefect `state.type` (SCHEDULED, PENDING, RUNNING, COMPLETED, FAILED,
CRASHED, CANCELLING, CANCELLED, PAUSED). After a cancel request the status route
can return `state: "CANCELLING"` (`stateName` "Cancelling") until the run stops.

`POST /jobplugins/prefect/jupyter-kernel/flow-run/:id/cancellation`

- 200 `{ "flowRunId": "<uuid>", "state": "CANCELLING" | "CANCELLED", "status": "Flow run cancellation requested" | "Flow run cancelled" }`
  - The backend now asks Prefect to stop the run (state CANCELLING). The real process
    can take up to about a minute to stop.
  - `state` is `CANCELLED` when the run had not started yet (it is cancelled at once),
    otherwise `CANCELLING`.
  - Cancelling a run that is already CANCELLING answers 200 again with
    `state: "CANCELLING"`.
  - Older backends answered `{ "flowRunId": "...", "status": "Flow run cancelled" }`
    with no `state`. The R helper still reads that as cancelled.
- 409 `{ "message": "Flow run already finished with state COMPLETED" }` when the state
  is COMPLETED, FAILED, CRASHED or CANCELLED.

Errors for both: 400 bad id (reuse `validateFlowrunId`), 404
`{ "message": "Strategus flow run not found" }` when Prefect has no such run or it is
not a Strategus kernel run, 500 otherwise.

### Code changes

- `jobplugins/src/api/PrefectAPI.ts`: the current `getFlowRunState` hides the HTTP
  status. Add a small method (or reuse `getFlowRunById` if it already keeps 404) that
  returns `null` on 404 so the service can tell "not found" from "Prefect down".
- `jobplugins/src/services/PrefectService.ts`:
  - `getStrategusKernelFlowRun(id, token)`: fetch the run; accept it only if
    `deployment_id` equals the `strategus_plugin/strategus_plugin` deployment (use
    existing `PrefectAPI.getDeployment`) and `parameters.options.mode === "kernel"`.
    Otherwise throw a not-found error.
  - `getStrategusFlowRunStatus(id, token)`: map to the trimmed shape above.
  - `cancelStrategusFlowRun(id, token)`: load via the guard, reject finished states
    with a conflict error, else call existing `prefectApi.cancelFlowRun`.
- `jobplugins/src/controllers/PrefectController.ts`: two handlers + routes
  (`router.get("/jupyter-kernel/flow-run/:id/status", validateFlowrunId, ...)`,
  `router.post("/jupyter-kernel/flow-run/:id/cancellation", validateFlowrunId, ...)`),
  mapping the service errors to 404 / 409 / 500.
- `plugins/functions/package.json`:
  - New scopes `rD2E.jupyter.kernel.flowRun.read` and
    `rD2E.jupyter.kernel.flowRun.cancel`, added to `STUDY_WRITE_DQD_RESEARCHER`
    (next to `...flowRun.add`, about line 936) and to whatever list grants admins
    their scopes, following how `.add` is declared.
  - Two scope entries right after the start-route entry (about line 2565), so they
    come before the `^/jobplugins(.*)` catch-all:
    `^/jobplugins/prefect/jupyter-kernel/flow-run/<uuid-regex>/status` GET → `.read`;
    `^/jobplugins/prefect/jupyter-kernel/flow-run/<uuid-regex>/cancellation` POST → `.cancel`.
    Do not add `portal.dataset.read` (role-only decision).

### Tests

- New Deno test `jobplugins/tests/prefect-kernel-flow-run.test.ts` (follow
  `tests/_setup.ts` patterns) with `PrefectAPI` stubbed: status mapping, 404 for a
  non-Strategus run, 404 for unknown id, 409 for cancel on finished run, 200 cancel
  on running run. Run with `deno task test` in `plugins/functions/jobplugins`.
- Extend `tests/backend_integration_tests/pg/specs/strategus_analysis_test.js` to
  also poll the new `/status` route (optional, if cheap).

## Part 2: rD2E helpers (trex-notebook)

### R code, in `plugins/notebook-plugin/src/kernels/rD2E.R`

Internals:

- `.rD2E_flow_run_id(x)`: accepts a string or a list with `flowrunId`; stops with
  "flowRunId must be a flow run id or the value returned by run_strategus_flow()".
- `.rD2E_flow_run_url(id, action)`: trims trailing `/` from `TREX__ENDPOINT_URL`,
  stops if host is empty, builds
  `{host}/jobplugins/prefect/jupyter-kernel/flow-run/{id}/{action}`.
- `.rD2E_request(method, url, headers, body_json = NULL)`: same sync-XHR pattern as
  `.rD2E_POST`, returns `list(status, content)` for any verb, so helpers can turn
  404 / 409 / 401 into friendly messages. `.rD2E_GET` and `.rD2E_POST` stay as is.
- `.rD2E_flow_run_error(status, content)`: `stop(..., call. = FALSE)` with the
  backend `message`; 401/403 text mentions an expired session or missing permission.

Exported:

- `get_strategus_flow_status(flowRunId)`: GET `/status`. Prints a short summary
  (id, state, message, started, ended, duration) via `message()`; when state is
  COMPLETED and `list_results` exists adds "Use list_results() to find the result."
  (not printed for other states); when CANCELLING adds "The run is being cancelled.";
  when FAILED/CRASHED shows the state message. Returns the list invisibly-friendly (plain list, times as
  POSIXct).
- `cancel_strategus_flow(flowRunId)`: POST `/cancellation`. On 200:
  - `state` is `CANCELLED` (or `state` is missing and status is "Flow run cancelled",
    an older backend): prints "Flow run <id> cancelled".
  - otherwise (CANCELLING): prints "Cancellation requested for flow run <id>." and
    "The run can take up to a minute to stop. Use get_strategus_flow_status() to check."
  - Returns the answer (flowRunId, state, status) invisibly.
  - On 409 it stops with the backend message.

### Wiring, tests, docs

- `src/kernels/rD2EBootstrap.ts`: add both names to `RD2E_FUNCTIONS`.
- `src/kernels/rD2EBootstrap.spec.ts`: assert the bootstrap contains both names.
- New `tests/r/rD2EFlowRun.test.R` (testthat, same approach as
  `rD2EResults.test.R`): source `rD2E.R`, stub `.rD2E_request`, check URL, bearer
  header, id handling (string and list), state printing, results hint, 404/409/401
  messages. Add it to the `test:r` script in `package.json`.
- Docs under `docs/user-guide/rD2E/`: `reference/get_strategus_flow_status.md`,
  `reference/cancel_strategus_flow.md`, README table rows, `PAGES` entries in
  `build_html.py` and regenerate the HTML, troubleshooting rows, and replace the
  "tracked by the platform team" line in `guides/submitting-a-study.md`.
  Note: this docs folder and the results helpers exist only on
  `SantanM/notebook-results-exploration`, not on `develop` yet. If still unmerged
  when work starts, base the new branch on that branch instead of `develop`
  (ask before doing so), otherwise the docs and the `list_results()` hint have no home.

## Later task: logs (design only, not built now)

- Backend: `GET /jobplugins/prefect/jupyter-kernel/flow-run/:id/logs?tail=50`, same
  guard and scope `.read`. New `PrefectAPI.getFlowRunLogs` calling Prefect
  `POST /logs/filter` with `flow_run_id.any_ = [id]`, `sort = TIMESTAMP_DESC`,
  `limit = tail` (page in 200s, cap tail at 1000), then reverse to time order.
  Response: `{ flowRunId, tail, logs: [{ timestamp, level, message }] }`.
- R: `get_strategus_flow_logs(flowRunId, tail = 50)` — like Linux `tail -n`: the
  last `tail` lines, printed as `time LEVEL message`, returned as a data.frame.

## Order of work

1. Start: `git fetch` in both repos; create worktrees/branches from latest
   `origin/develop` (see docs note above). Save this design as
   `docs/superpowers/specs/2026-12-08-rd2e-flow-run-status-design.md` in trex-notebook.
2. Backend PR (tests first), in Data2Evidence.
3. trex-notebook PR (R tests first), then docs.

## Verification

- Backend unit: `deno task test` in `plugins/functions/jobplugins`.
- R: `npm run test:r` and `npm test` in `plugins/notebook-plugin`.
- End to end on the d2e local stack (deploy steps from trex-notebook `CLAUDE.md`):
  log in as a `STUDY_WRITE_DQD_RESEARCHER` (non-admin) user, in an R cell run
  `run <- run_strategus_flow(...)`, then `get_strategus_flow_status(run)` until it
  ends; start another run and `cancel_strategus_flow(run)` (expect "Cancellation
  requested", then `get_strategus_flow_status(run)` shows CANCELLING and later
  CANCELLED); once it is CANCELLED, call cancel again and expect the "already
  finished" message; call status with a non-Strategus flow run
  id and expect "not found". Confirm the same user still gets 403 on the admin route
  `/jobplugins/prefect/flow-run/:id/state`.
