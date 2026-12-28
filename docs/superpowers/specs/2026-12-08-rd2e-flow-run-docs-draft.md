# Draft user-guide pages for the flow run helpers (issue #3722)

Status: draft. `docs/user-guide/rD2E/` does not exist on `develop` yet (it lives on
`SantanM/notebook-results-exploration`). Once that branch is merged, move the pages
below into `docs/user-guide/rD2E/`, then do the wiring in the last section and run
`build_html.py`.

---

## File: `reference/get_strategus_flow_status.md`

```markdown
# get_strategus_flow_status()

Check the state of a run you started with [run_strategus_flow()](run_strategus_flow.md): is it waiting, running, finished or failed.

## Usage

```r
get_strategus_flow_status(flowRunId)
```

## Arguments

| Argument | Type | Default | Meaning |
|---|---|---|---|
| `flowRunId` | text, or list | required | The flow run ID, or the value returned by `run_strategus_flow()`. |

## Value

A list. It is also summarised in the notebook output.

| Element | Contents |
|---|---|
| `flowRunId` | The run ID. |
| `name` | The run name. |
| `state` | One of `SCHEDULED`, `PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `CRASHED`, `CANCELLING`, `CANCELLED`, `PAUSED`. `CANCELLING` means a cancel was requested and the run is still stopping. |
| `stateName` | The state in words, for example `Running`. |
| `message` | A note about the state, for example the reason a run failed. `NA` if there is none. |
| `createdAt` | When the run was created (UTC date-time). |
| `startTime` | When the run started (UTC date-time). `NA` if it has not started. |
| `endTime` | When the run ended (UTC date-time). `NA` while it is still going. |
| `durationSeconds` | How long the run took, in seconds. While the run is still going, this is the time elapsed so far. `NA` if it has not started. |

```r
status <- get_strategus_flow_status(run)
```

```
Flow run 923fb707-c76f-45cd-ba05-4a8c8d03a214
  State:    COMPLETED
  Started:  2026-12-08 10:00:05 UTC
  Ended:    2026-12-08 10:12:41 UTC
  Duration: 756.0 seconds
Use list_results() to find the result.
```

When the state is `COMPLETED` and [list_results()](list_results.md) is available in your notebook, the output ends with a pointer to it. If `list_results()` is not available, that last line is left out. When the state is `CANCELLING`, the output ends with `The run is being cancelled.`

## Important

- `COMPLETED` means the run finished. Look at the results to check the analysis itself.
- You can only check runs started from a notebook with `run_strategus_flow()`. Any other run ID answers "No Strategus flow run with that id was found".
- Checking a run does not change it.

## Examples

```r
run <- run_strategus_flow(
  analysisSpecification = analysisSpecifications,
  options               = options
)

get_strategus_flow_status(run)       # pass the value you got back
get_strategus_flow_status("923fb707-c76f-45cd-ba05-4a8c8d03a214")   # or the ID

status <- get_strategus_flow_status(run)
status$state
```

## See also

- [run_strategus_flow()](run_strategus_flow.md)
- [cancel_strategus_flow()](cancel_strategus_flow.md)
- [list_results()](list_results.md)
```

---

## File: `reference/cancel_strategus_flow.md`

```markdown
# cancel_strategus_flow()

Stop a run you started with [run_strategus_flow()](run_strategus_flow.md).

## Usage

```r
cancel_strategus_flow(flowRunId)
```

## Arguments

| Argument | Type | Default | Meaning |
|---|---|---|---|
| `flowRunId` | text, or list | required | The flow run ID, or the value returned by `run_strategus_flow()`. |

## Value

The answer from D2E (a list with the run ID, `state` and `status`), returned without printing. `state` is `"CANCELLING"` or `"CANCELLED"`.

For a run that is going, D2E asks the run to stop. The notebook output shows:

```
Cancellation requested for flow run 923fb707-c76f-45cd-ba05-4a8c8d03a214.
The run can take up to a minute to stop. Use get_strategus_flow_status() to check.
```

A run that has not started yet is cancelled at once. The notebook output shows:

```
Flow run 923fb707-c76f-45cd-ba05-4a8c8d03a214 cancelled
```

## Important

- **A finished run cannot be cancelled.** If the run is `COMPLETED`, `FAILED`, `CRASHED` or already `CANCELLED`, you get an error such as `Flow run already finished with state COMPLETED (status 409)`. Nothing is changed.
- **The run can take up to a minute to stop.** Right after you cancel, the state is `CANCELLING`. It becomes `CANCELLED` when the run has stopped.
- Use [get_strategus_flow_status()](get_strategus_flow_status.md) to see the run reach `CANCELLED`.
- If you cancel a run that is already `CANCELLING`, you get the same "Cancellation requested" answer. Nothing is changed.
- Cancelling stops the run. It cannot be resumed; submit a new run instead.

## Examples

```r
cancel_strategus_flow(run)
cancel_strategus_flow("923fb707-c76f-45cd-ba05-4a8c8d03a214")
```

## See also

- [get_strategus_flow_status()](get_strategus_flow_status.md)
- [run_strategus_flow()](run_strategus_flow.md)
```

---

## Wiring to do when the user guide is on the branch

1. `README.md` function table, two new rows (after `run_strategus_flow`):

   | [`get_strategus_flow_status()`](reference/get_strategus_flow_status.md) | Check whether a submitted run is running, finished or failed |
   | [`cancel_strategus_flow()`](reference/cancel_strategus_flow.md) | Stop a submitted run |

   In "How they fit together", after `run_strategus_flow()`:
   `→ get_strategus_flow_status()      check progress (and cancel_strategus_flow() to stop)`.
   In "Contents", add both pages to the Reference line.

2. `build_html.py`: add two `PAGES` entries for the new reference pages, then regenerate `rD2E-user-guide.html`.

3. `guides/troubleshooting.md`, new section after `run_strategus_flow()`:

   ## get_strategus_flow_status() and cancel_strategus_flow()

   | Message | What to do |
   |---|---|
   | `flowRunId must be a flow run id or the value returned by run_strategus_flow()` | Pass the ID text, or the value you got from `run_strategus_flow()`. |
   | `Your session may have expired, or you do not have permission to do this (status 401/403)` | Sign in again and re-run your cells. If it persists, you may not have the role needed to run studies; ask your administrator. |
   | `No Strategus flow run with that id was found (status 404)` | Check the ID. Only runs started with `run_strategus_flow()` from a notebook can be checked. |
   | `Flow run already finished with state <state> (status 409)` | The run is over, so it cannot be cancelled. Use `get_strategus_flow_status()` to see how it ended. |
   | `The server rejected the id: not a valid flow run id (status 400)` | The text is not a flow run ID. Copy the ID again, or pass the value you got from `run_strategus_flow()`. |
   | `Could not reach the server (network error)` | Check your connection and re-run the cell. If it persists, contact the platform team. |
   | `Unexpected answer from the server; your session may have expired.` | Sign in again and re-run the cell. |
   | `TREX__ENDPOINT_URL is not set, so the flow run cannot be reached` | Restart the R kernel and run the cell again. If it persists, contact the platform team. |
   | Any other message with `(status 500)` | Try again in a minute. If it persists, contact the platform team with the message. |

4. `guides/submitting-a-study.md`: replace
   "Runs take time, and progress is tracked by the platform team. To ask about a run, send them the `flowrunId`."
   with
   "Runs take time. Check progress with [get_strategus_flow_status()](../reference/get_strategus_flow_status.md), and stop a run with [cancel_strategus_flow()](../reference/cancel_strategus_flow.md)."
