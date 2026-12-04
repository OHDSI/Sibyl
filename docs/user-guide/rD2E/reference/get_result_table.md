# get_result_table()

Read one table of the loaded result into a data frame. You can pick columns, filter rows, and limit the number of rows.

## Usage

```r
get_result_table(table, columns = NULL, filter = NULL, limit = NULL)
```

## Arguments

| Argument | Type | Default | Meaning |
|---|---|---|---|
| `table` | text | required | A table name from [list_result_tables()](list_result_tables.md), written exactly as shown there. |
| `columns` | character vector | `NULL` (all columns) | The columns to read, in the order you want them. Upper and lower case don't matter: `"start_year"` finds `START_YEAR`. |
| `filter` | text | `NULL` (all rows) | One SQL condition that says which rows to keep, for example `"cohort_id = 2 AND cohort_subjects > 100"`. Put text values in single quotes: `"database_id = 'my_database'"`. Column names in the condition ignore case. |
| `limit` | whole number | `NULL` (no limit) | The largest number of rows to read. 1 or more. |

`filter` only reads. It must be a single condition: it cannot contain a `;` that starts another statement.

## Value

A data frame with the rows and columns you asked for. With no options you get the whole table. When no row matches the filter, you get a data frame with no rows.

The column names are the real names of the table, also when you wrote them in another case. Some tables have upper-case names (for example the Cohort Incidence tables), others lower-case names. To always work with lower-case names:

```r
names(my_table) <- tolower(names(my_table))
```

```r
cohort_counts <- get_result_table("cg_cohort_count")
print(cohort_counts)
```

```
# A tibble: 3 × 4
  database_id cohort_id cohort_entries cohort_subjects
  <chr>           <int>          <int>           <int>
1 my_database         2             61              61
2 my_database         3            183             183
3 my_database         4             71              71
```

## Examples

```r
# Two columns, only the larger cohorts
big_cohorts <- get_result_table(
  "cg_cohort_count",
  columns = c("cohort_id", "cohort_subjects"),
  filter  = "cohort_subjects > 100"
)
print(big_cohorts)
```

```
# A tibble: 1 × 2
  cohort_id cohort_subjects
      <int>           <int>
1         3             183
```

```r
# A first look at a large table: three rows only
print(get_result_table("ci_incidence_summary", limit = 3))
```

```r
# Rows where a value is missing or present
with_rate <- get_result_table(
  "ci_incidence_summary",
  columns = c("target_cohort_definition_id", "start_year", "incidence_rate_p100py"),
  filter  = "incidence_rate_p100py IS NOT NULL"
)
names(with_rate) <- tolower(names(with_rate))
print(with_rate)
```

## See also

- [describe_result_table()](describe_result_table.md) to see the columns first
- [query_result()](query_result.md) for joins, totals and anything a filter can't do
- [Exploring results](../guides/exploring-results.md)
