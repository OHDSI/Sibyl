# list_results()

List the Strategus results you can explore, and show which ones are ready to load.

## Usage

```r
list_results()
```

## Arguments

None.

## Value

A data frame with one row per result, newest first:

| Column | Contents |
|---|---|
| `name` | The name of the result. Use it in [load_result()](load_result.md). |
| `size` | The size of the result file, for example `15.6 KB` |
| `added` | When the result was added (UTC) |
| `available` | `TRUE` if the result is in this browser and can be loaded. `FALSE` if you need to download it first in ATLAS → **Studies** → **Results**. |
| `id` | The ID of the result. Use it in `load_result(id = ...)` when two results have the same name. |

```r
print(list_results())
```

```
# A tibble: 3 × 5
  name            size    added               available id
  <chr>           <chr>   <dttm>              <lgl>     <chr>
1 my_result       15.6 KB 2026-10-15 09:01:42 TRUE      3f2a9c1e-5b7d-4e8a-9c21-7d4f0a6b1e52
2 my_other_result 10.5 MB 2026-10-09 08:20:28 FALSE     8d41b7f0-2c6a-4f39-b5e8-1a9c3d7e6f04
3 my_other_result 23.4 MB 2026-10-02 07:50:48 FALSE     c7e5a2d9-9b1f-4a63-8e0d-5f2b4c8a1d37
```

When the list is wide, the notebook shortens long values with `…`.

## Examples

```r
# Everything you can see
results <- list_results()
print(results)

# Only the results that are ready to load
print(results[results$available, c("name", "added")])
```

## See also

- [load_result()](load_result.md) to load one of the results
- [Exploring results](../guides/exploring-results.md)
