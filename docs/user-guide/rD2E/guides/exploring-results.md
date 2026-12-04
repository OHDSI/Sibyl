# Exploring results

When a Strategus run has finished, you can open its result in the notebook and work with its tables in R: list them, read them into data frames, run SQL, and draw charts.

The examples use a result called `my_result` that has Cohort Generator and Cohort Incidence tables. Replace the name with your own, and expect other tables and numbers.

## Before you start

- [ ] The result is in this browser. Open ATLAS → **Studies** → **Results** and download it there [TO VERIFY] the download button, or add a result file with **Import result**. The notebook reads that copy; it does not download anything itself.
- [ ] You are in an **R cell**.

Use `print()` to show a data frame or a chart, as the examples do.

## 1. Find your result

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

You can load the results where `available` is `TRUE`. For the others, download them in **Studies** → **Results** first, then run the cell again.

## 2. Load it

```r
load_result("my_result")
```

```
Loaded "my_result": 19 tables (2 skipped)
```

You will usually also see a warning that two files named `resultsDataModelSpecification.csv` were skipped. That is expected and does not affect your data. See [Troubleshooting](troubleshooting.md).

If two results have the same name, load by ID instead: `load_result(id = "...")`, with the `id` from `list_results()`.

## 3. See which tables it has

```r
print(list_result_tables())
```

```
# A tibble: 19 × 3
   table                         module            rows
   <chr>                         <chr>            <int>
 1 cg_cohort_count               Cohort generator     3
 2 cg_cohort_count_neg_ctrl      Cohort generator     0
 3 cg_cohort_definition          Cohort generator     3
 4 cg_cohort_definition_neg_ctrl Cohort generator     0
 5 cg_cohort_generation          Cohort generator     3
 6 cg_cohort_inc_result          Cohort generator    18
 7 cg_cohort_inc_stats           Cohort generator    10
 8 cg_cohort_inclusion           Cohort generator     5
 9 cg_cohort_subset_definition   Cohort generator     0
10 cg_cohort_summary_stats       Cohort generator     6
11 ci_age_group_def              Cohort incidence    13
12 ci_incidence_summary          Cohort incidence    50
13 ci_outcome_def                Cohort incidence     1
14 ci_subgroup_def               Cohort incidence     1
15 ci_tar_def                    Cohort incidence     1
16 ci_target_def                 Cohort incidence     2
17 ci_target_outcome_ref         Cohort incidence     2
18 database_meta_data            Other                1
19 resultsDataModelSpecification Other               53
```

The tables depend on the modules of your study. A result without Cohort Incidence has no `ci_` tables.

## 4. Look at one table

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

## 5. Read a table

```r
cohort_counts <- get_result_table("cg_cohort_count")
print(cohort_counts)
```

`cohort_counts` is an ordinary data frame. Use it like any other.

## 6. Pick columns and filter rows

Read only what you need. `columns` picks the columns, `filter` keeps the rows that match a condition, `limit` stops after a number of rows.

```r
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

Some tables have upper-case column names, for example `ci_incidence_summary`. You can write the names in lower case in `columns` and `filter`. The data frame you get back has the table's own names, so make them lower case before you go on:

```r
overall <- get_result_table(
  "ci_incidence_summary",
  columns = c("target_cohort_definition_id", "persons_at_risk", "outcomes", "incidence_rate_p100py"),
  filter  = "gender_id IS NULL AND age_group_id IS NULL AND start_year IS NULL"
)
names(overall) <- tolower(names(overall))
print(overall)
```

```
# A tibble: 2 × 4
  target_cohort_definition_id persons_at_risk outcomes incidence_rate_p100py
                        <int>           <int>    <int>                 <dbl>
1                           2              61       15                  2.20
2                           3             183       26                  1.18
```

In this table a row with no gender, no age group and no year is the overall figure for the cohort.

## 7. Run SQL

For totals, sorting and joins, write a query. Queries only read: the result is never changed.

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

## 8. Draw charts

The first chart in a notebook session can take longer, up to a minute or two, while ggplot2 is loaded. Later charts are quick.

### Subjects per cohort

```r
library(ggplot2)

cohort_counts <- get_result_table("cg_cohort_count")

cohort_plot <- ggplot(cohort_counts, aes(x = factor(cohort_id), y = cohort_subjects)) +
  geom_col() +
  labs(x = "Cohort ID", y = "Subjects", title = "Subjects per cohort") +
  theme_minimal()
print(cohort_plot)
```

![Bar chart: subjects per cohort](../../img/results-cohort-counts-chart.png)

### Incidence rate by age group

This needs the Cohort Incidence tables. The query joins the rates with the names of the age groups, keeps the rows for all genders and all years, and leaves out rows that have no rate. It gives every column a lower-case name with `AS`.

```r
rates <- query_result("
  SELECT s.target_cohort_definition_id AS target_id,
         s.tar_id                      AS tar_id,
         a.age_group_name              AS age_group,
         a.min_age                     AS min_age,
         s.incidence_rate_p100py       AS rate
  FROM ci_incidence_summary s
  JOIN ci_age_group_def a ON a.age_group_id = s.age_group_id
  WHERE s.gender_id IS NULL
    AND s.start_year IS NULL
    AND s.incidence_rate_p100py IS NOT NULL
  ORDER BY target_id, min_age
")
if (nrow(rates) == 0) stop("This result has no incidence rates by age group.")

# Keep one time at risk: the lowest ID that has rates
tar <- min(rates$tar_id)
rates <- rates[rates$tar_id == tar, ]
print(rates)
```

```
# A tibble: 4 × 5
  target_id tar_id age_group min_age  rate
      <int>  <int> <chr>       <int> <dbl>
1         2      1 20 - 29        20  1.76
2         2      1 30 - 39        30  2.30
3         3      1 20 - 29        20  1.33
4         3      1 30 - 39        30  1.07
```

Some rates in a result are empty. The query leaves those rows out, so a cohort or an age group can be missing from the chart.

Draw one line per target cohort:

```r
library(ggplot2)

# Keep the age groups in order of age
rates$age_group <- factor(rates$age_group, levels = unique(rates$age_group[order(rates$min_age)]))

incidence_plot <- ggplot(rates, aes(x = age_group, y = rate,
                                    colour = factor(target_id), group = target_id)) +
  geom_line() +
  geom_point() +
  labs(x = "Age group", y = "Incidence rate per 100 person-years",
       colour = "Target cohort ID", title = "Incidence rate by age group") +
  theme_minimal()
print(incidence_plot)
```

![Line chart: incidence rate by age group, one line per target cohort](../../img/results-incidence-chart.png)

The names of the target cohorts are in the table `ci_target_def`.

## Tips

- **One result at a time.** Loading another result replaces the one you had. To compare two results, read the tables you need from the first into data frames, then load the second.
- **Load again after a restart.** After a kernel restart or a page reload, nothing is loaded. Run your `load_result()` cell again, then the cells after it.
- **The helpers don't download.** A result must be in this browser before you can load it. If `available` is `FALSE` in `list_results()`, download the result in **Studies** → **Results**.
- **Large results.** Loading reads every table, so a large result takes longer to load. After that, read only what you need: use `columns`, `filter` and `limit`, or let `query_result()` do the counting and summing, instead of reading a whole large table into a data frame.
- **Table names are exact.** Write a table name as `list_result_tables()` shows it. Column names can be in any case.

## See also

- Reference: [list_results()](../reference/list_results.md) · [load_result()](../reference/load_result.md) · [list_result_tables()](../reference/list_result_tables.md) · [describe_result_table()](../reference/describe_result_table.md) · [get_result_table()](../reference/get_result_table.md) · [query_result()](../reference/query_result.md) · [result_connection()](../reference/result_connection.md)
- [Troubleshooting](troubleshooting.md)
