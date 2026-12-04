# load_result()

Load one Strategus result into the notebook, so you can read its tables. The other results helpers work on the result you loaded.

## Usage

```r
load_result(name, id = NULL)
```

## Arguments

| Argument | Type | Default | Meaning |
|---|---|---|---|
| `name` | text | required, unless you give `id` | The name of the result, as shown by [list_results()](list_results.md). Upper and lower case don't matter. The name as shown in ATLAS → **Studies** → **Results** works too. |
| `id` | text | `NULL` | The `id` of the result from `list_results()`. Use it when two results have the same name. |

## Value

Prints one line that says what was loaded:

```
Loaded "my_result": 19 tables (2 skipped)
```

It also returns a list. You only see it if you keep it in a variable:

| Element | Contents |
|---|---|
| `name` | The name of the loaded result |
| `id` | Its ID |
| `format` | `"zip-csv"` for a ZIP file of CSV tables, `"duckdb"` for a database file |
| `tables` | The number of tables loaded |
| `skipped` | A data frame of the files that were not loaded (`file`, `reason`). Empty when everything was loaded. |

## Important

- **The result must already be in this browser.** `load_result()` does not download anything. Download the result first in ATLAS → **Studies** → **Results**.
- **One result is loaded at a time.** Loading another result replaces the one you had.
- **The loaded result does not survive a kernel restart.** Run the `load_result()` cell again after a restart or a page reload.
- When some files are skipped, you also get a warning that lists them. See [Troubleshooting](../guides/troubleshooting.md).

## Examples

```r
# Load by name
load_result("my_result")
```

```r
# Two results have the same name: load by ID
results <- list_results()
print(results[, c("name", "added", "id")])

load_result(id = "3f2a9c1e-5b7d-4e8a-9c21-7d4f0a6b1e52")
```

```r
# Keep the summary and look at the skipped files
loaded <- load_result("my_result")
print(loaded$tables)
print(loaded$skipped$file)
```

## See also

- [list_results()](list_results.md) to find the name or the ID
- [list_result_tables()](list_result_tables.md) to see what you loaded
- [Exploring results](../guides/exploring-results.md)
