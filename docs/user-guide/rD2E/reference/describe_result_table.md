# describe_result_table()

Show what one table of the loaded result looks like: its columns, their types, and its first rows.

## Usage

```r
describe_result_table(table, n = 5)
```

## Arguments

| Argument | Type | Default | Meaning |
|---|---|---|---|
| `table` | text | required | A table name from [list_result_tables()](list_result_tables.md), written exactly as shown there. |
| `n` | whole number | `5` | How many rows to show. `0` shows the columns only. |

## Value

Prints the description. You don't need `print()` around it.

```r
describe_result_table("cg_cohort_count", n = 3)
```

```
cg_cohort_count (Cohort generator): 3 rows, 4 columns

Columns:
# A tibble: 4 × 2
  column          type
  <chr>           <chr>
1 database_id     VARCHAR
2 cohort_id       INTEGER
3 cohort_entries  INTEGER
4 cohort_subjects INTEGER

First 3 rows:
# A tibble: 3 × 4
  database_id cohort_id cohort_entries cohort_subjects
  <chr>           <int>          <int>           <int>
1 my_database         2             61              61
2 my_database         3            183             183
3 my_database         4             71              71
```

The types are database types: `VARCHAR` is text, `INTEGER` is a whole number, `DOUBLE` is a number with decimals.

A table with many columns does not fit on the screen. The first rows then show the first columns, and the rest are listed below them as "more variables". The **Columns** list is always complete.

It also returns the column list (`column`, `type`) as a data frame. You only see it if you keep it in a variable.

## Examples

```r
# Columns only
describe_result_table("ci_incidence_summary", n = 0)
```

```r
# Keep the column list and use it
columns <- describe_result_table("cg_cohort_count", n = 0)
print(columns$column)
```

## See also

- [list_result_tables()](list_result_tables.md) for the table names
- [get_result_table()](get_result_table.md) to read the table into a data frame
