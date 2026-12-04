# query_result()

Run one SQL query on the loaded result and get the answer as a data frame. Use it to join tables, count, sum, or sort.

## Usage

```r
query_result(sql)
```

## Arguments

| Argument | Type | Default | Meaning |
|---|---|---|---|
| `sql` | text | required | One SQL query. The tables are the ones listed by [list_result_tables()](list_result_tables.md). |

Rules for the query:

- **Read-only.** The query must read data: it starts with `SELECT`, `WITH`, `FROM`, `VALUES`, `TABLE`, `SUMMARIZE`, `DESCRIBE`, `SHOW` or `EXPLAIN`. Statements that change something (`INSERT`, `UPDATE`, `DELETE`, `CREATE`, `DROP` and so on) are refused. The loaded result is never changed.
- **One statement per call.** Two statements separated by `;` are refused.
- Table and column names in the SQL ignore case.

## Value

A data frame with the result of the query.

```r
totals <- query_result("
  SELECT database_id, COUNT(*) AS cohorts, SUM(cohort_subjects) AS subjects
  FROM cg_cohort_count
  GROUP BY database_id
")
print(totals)
```

```
# A tibble: 1 × 3
  database_id cohorts subjects
  <chr>         <dbl>    <dbl>
1 my_database       3      315
```

Counts and sums come back as ordinary numbers (`<dbl>`).

A column keeps the name it has in the table, and some tables have upper-case names. Give a column the name you want with `AS`, as the join example below does.

## Examples

```r
# Sort and keep the top rows
print(query_result("
  SELECT cohort_id, cohort_subjects
  FROM cg_cohort_count
  ORDER BY cohort_subjects DESC
  LIMIT 2
"))
```

```
# A tibble: 2 × 2
  cohort_id cohort_subjects
      <int>           <int>
1         3             183
2         4              71
```

```r
# Join two tables: incidence rates with the name of each age group
rates <- query_result("
  SELECT s.target_cohort_definition_id AS target_id,
         a.age_group_name              AS age_group,
         s.incidence_rate_p100py       AS rate
  FROM ci_incidence_summary s
  JOIN ci_age_group_def a ON a.age_group_id = s.age_group_id
  WHERE s.incidence_rate_p100py IS NOT NULL
")
print(rates)
```

## See also

- [get_result_table()](get_result_table.md) when you only need one table
- [result_connection()](result_connection.md) if you prefer DBI
- [Exploring results](../guides/exploring-results.md)
