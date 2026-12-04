# result_connection()

Get the database connection of the loaded result, for people who prefer to work with the DBI package. Most users don't need it: [get_result_table()](get_result_table.md) and [query_result()](query_result.md) cover the same ground.

## Usage

```r
result_connection()
```

## Arguments

None. Load a result first with [load_result()](load_result.md).

## Value

A DBI connection to the loaded result. Its tables are the ones listed by [list_result_tables()](list_result_tables.md).

## Important

- **The connection stops working when you load a result again** (the same one or another), and after a kernel restart. Call `result_connection()` again after each `load_result()`.
- **Don't close it.** If you call `DBI::dbDisconnect()` on it, the result is no longer loaded and you have to run `load_result()` again.
- Statements you send through the connection are not checked the way [query_result()](query_result.md) checks them. If you change a table through it, you change only the copy loaded in this notebook session. The result itself is not changed, and `load_result()` brings back the original.

## Examples

```r
con <- result_connection()

# The tables, and the columns of one table
print(DBI::dbListTables(con))
print(DBI::dbListFields(con, "cg_cohort_count"))

# A query
print(DBI::dbGetQuery(con, "SELECT COUNT(*) AS cohorts FROM cg_cohort_count"))
```

```
  cohorts
1       3
```

## See also

- [query_result()](query_result.md) for the same queries without DBI
- [load_result()](load_result.md)
