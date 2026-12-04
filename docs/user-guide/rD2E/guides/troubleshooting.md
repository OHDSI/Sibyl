# Troubleshooting

Every message rD2E can show, with what to do.

## Signed out

| You see | What to do |
|---|---|
| ATLAS shows *Your session has expired. Please sign in again.* | Sign in again. Then run your cells again from the top: the notebook's R session starts fresh. |

Long sessions also expire. If rD2E calls start failing after the notebook has been open a long time, sign in again (reload the page if needed) and re-run your cells.

## get_cohort_definition_set()

| Message | What to do |
|---|---|
| `Fetching cohortId: <id>` (red) | Nothing. It's a progress message. |
| `Must provide a non-zero length cohortIds vector.` | Pass at least one cohort ID |
| `HTTP GET failed with status <code>: <details>` | Check the ID exists in ATLAS → Cohort Definitions. If you were signed out, sign in again and re-run. |

## create_cohort_definition()

| Message | What to do |
|---|---|
| `Name must be provided and cannot be empty.` | Give the cohort a name |
| `Description must be provided and cannot be empty.` | Add a description |
| `Cohort definition must be provided and cannot be empty.` | Pass the definition |
| `cohort_definition must be a list or a JSON string.` | Pass a list or JSON text |
| `Cohort definition JSON must contain an 'expression' field.` | Use a complete ATLAS export |
| `Error occurred while creating cohort definition for cohort: <name>` | Sign in again and retry; if it persists, contact the platform team with the status code shown above it |

## create_options()

| Message | What to do |
|---|---|
| `analysis_results_name must be a single string` | Pass one piece of text |
| `analysis_results_name must not contain control characters` | Remove line breaks and tabs |
| `analysis_results_name must be at most 255 characters` | Shorten the name |

## run_strategus_flow()

| Message | What to do |
|---|---|
| `options must be provided; use create_options() to build them` | Pass `options = create_options(...)`. Nothing was submitted. |
| `Request failed with status code <code>` | Sign in again, re-run your cells, then submit again. If it persists, contact the platform team with the code. |

## Not an rD2E message, but common

| You see | What to do |
|---|---|
| `Requested package <name> not found in webR binary repo.` | The package isn't available in the notebook. Contact the platform team. |
| `object 'cohortDefinitionSet' not found` (or another name) [TO VERIFY] exact wording | A cell above wasn't run. Run the cells from the top. |

## Results helpers

These are the messages of `list_results()`, `load_result()`, `list_result_tables()`, `describe_result_table()`, `get_result_table()`, `query_result()` and `result_connection()`.

The notebook shows an error in red as `Error in unknown source:` followed by the message. The lines under it are technical details; you can ignore them. When a cell stops with an error, the output of its earlier lines is not shown.

### Any results helper

| Message | What to do |
|---|---|
| `No result is loaded. Run load_result("<name>") first — see list_results().` | Run your `load_result()` cell, then this cell again. This is normal after a kernel restart or a page reload: the loaded result is gone then. |

### list_results()

| Message | What to do |
|---|---|
| Warning: `could not reach the results service; showing results available in this browser — reconnect the kernel if your session expired (<details>)` | The list shows only the results that are in this browser; you can still load them. To see the full list, sign in again and re-run your cells. |

### load_result()

| Message | What to do |
|---|---|
| `Loaded "<name>": <n> tables (<k> skipped)` | Nothing. The result is loaded. |
| Warning: `<k> table(s) could not be read and were skipped: <file> (<reason>); ...` | The result is loaded without those files. Expect this for `resultsDataModelSpecification.csv`: a result holds several files with that name, the first one is loaded and the others are skipped with the reason `same table name as <file>, which was kept`. It does not affect your data. For any other file, check that the table you need is in `list_result_tables()`; if it is missing, contact the platform team with the warning text. |
| `No result matches "<name>". See list_results() for the available results.` | Check the name against `print(list_results())` |
| `"<name>" matches <n> results, so nothing was loaded. Pick one by id, e.g. load_result(id = "<id>"):` followed by the list of matching results | Several results have this name. Pick the one you want from the list (it shows when each was added) and load it with `load_result(id = "<id>")`. |
| `Result "<name>" is not available in this browser; download it in Studies → Results first.` | Download the result in ATLAS → **Studies** → **Results**, then run the cell again. In the list above, results marked `(not in this browser)` need the same. |
| `No result has id "<id>". See list_results().` | Copy the `id` from `print(list_results())` |
| `` `name` is required (or pass `id`). See list_results(). `` | Give a name: `load_result("my_result")` |
| `` `name` must be a single string, as shown by list_results(). `` | Pass one name, in quotes |
| `` `id` must be a single result id. See list_results(). `` | Pass one ID, in quotes |
| `Could not read "<name>": <reason>` [TO VERIFY] | The file is damaged or is not a Strategus result. No result is loaded after this error. Download the result again in **Studies** → **Results** and load it again. If it persists, contact the platform team with the message. |

A name that is not found, matches several results, or is not in this browser leaves the result you had loaded as it was.

### list_result_tables(), describe_result_table(), get_result_table()

| Message | What to do |
|---|---|
| `Unknown table "<name>" — see list_result_tables().` | Check the name against `print(list_result_tables())`. Table names must match exactly, including upper and lower case. If the table is not in the list, the result was made without that module. |
| `` `table` must be a single table name — see list_result_tables(). `` | Pass one table name, in quotes |
| `` `n` must be a non-negative whole number. `` | Use `n = 0`, `n = 5`, and so on |
| `Unknown column "<name>" in table "<table>" — see describe_result_table("<table>"). Columns are: <list>.` | Check the spelling against the list in the message. Case doesn't matter. |
| `` `columns` must be a character vector of column names, e.g. c("cohort_id", "database_id"). `` | Pass the names in quotes inside `c(...)` |
| `` `columns` has duplicate names: "<name>". `` (also `... given more than once (names are matched ignoring case).`) | Name each column once |
| `` `filter` must be a single non-empty string, e.g. "cohort_id = 1 AND database_id = 'x'". `` | Pass the condition as one piece of text |
| `` `filter` must be a single condition: a ';' outside strings and comments would start another statement. `` | Remove the `;` from the filter |
| `` `limit` must be a positive whole number. `` | Use `limit = 1` or more |
| `get_result_table("<table>"): <database message>`, for example `Binder Error: Referenced column "<name>" not found in FROM clause!` | The filter is not valid SQL for this table. Check the column names with `describe_result_table()`, and put text values in single quotes. |

### query_result()

| Message | What to do |
|---|---|
| `query_result: only read-only queries are allowed (SELECT, WITH, FROM, VALUES, TABLE, SUMMARIZE, DESCRIBE, SHOW, EXPLAIN); the loaded result is never changed. This statement starts with <word>.` | Queries can only read. Rewrite the statement as a `SELECT`. To change data, read it into a data frame and change the data frame. |
| `query_result: only one statement can be run per call.` | Remove the `;` between statements and run each query in its own `query_result()` call |
| `` `sql` must be a single non-empty SQL string. `` | Pass the query as one piece of text |
| `query_result: <database message>`, for example `Catalog Error: Table with name <name> does not exist!` or `Binder Error: Referenced column "<name>" not found in FROM clause!` | The SQL is not valid for this result. Check table names with `list_result_tables()` and column names with `describe_result_table()`. |

### Not a results message, but common

| You see | What to do |
|---|---|
| ``Error in `my_table[my_table$column_name == ..., ]`: An error occurred evaluating R code.`` (or a similar error on a line that uses `$`) | The column has another name in the data frame, often the same name in upper case. Print `names(my_table)`. Make the names lower case with `names(my_table) <- tolower(names(my_table))`, or name the columns with `AS` in your SQL. |
