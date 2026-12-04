# Exploring Strategus results in a notebook

You can open a Strategus result in a notebook and work with its tables in R. You can
list the tables, read them as data frames, run SQL, and draw charts.

This works in **R cells only**. Result exploration is not available in Python cells.
If you call one of these functions in a Python cell, you get an ordinary
"name is not defined" error.

## Before you start

1. Download (or import) the result in **Studies → Results**. The notebook reads the
   copy that is stored in your browser. It does not download anything itself.
2. Open a notebook and choose the **R** kernel.
3. Start the cell with `library(rD2E)`. All the functions below come from this package.

Good to know:

- The first load can be slow. Some R packages are installed the first time you use them.
- One result is loaded at a time. Loading a new result replaces the old one.
- After you restart the kernel, the loaded result is gone. Run your load cell again.
- A data frame or a plot that is the last value of a cell does not show anything yet
  (known gap). Wrap it in `print()`, as the examples below do.

## The functions

Run the load example first. The other examples need a loaded result. Replace
`my-results.zip` with a name from `list_results()`.

### `list_results()`

Shows the results you can load. `available` is `TRUE` when the file is in this browser.

```r
library(rD2E)
print(list_results())
```

### `load_result()`

Loads one result by name. It prints one line with the number of tables.

```r
library(rD2E)
load_result("my-results.zip")
```

If two results have the same name, you get an error that lists them. Then load by id:
`load_result("my-results.zip", id = "<id from list_results()>")`.

### `list_result_tables()`

Lists the tables with their module and row count.

```r
print(list_result_tables())
```

### `describe_result_table()`

Shows the columns, their types, and the first rows of one table. It prints the
output itself, so it needs no `print()`. Use `n` to change the number of rows.

```r
need <- c("cg_cohort_count")
missing <- setdiff(need, list_result_tables()$table)
if (length(missing)) {
  stop("This result does not have the table(s): ", paste(missing, collapse = ", "),
       ". Run print(list_result_tables()) to see what it has.")
}

describe_result_table("cg_cohort_count", n = 3)
```

### `get_result_table()`

Returns a table as a data frame. You can pick columns, filter rows with a SQL
condition, and limit the number of rows.

Column names can be upper case in some tables (for example `START_YEAR` in the
Cohort Incidence tables) and lower case in others (for example `cohort_id`). When you
pick columns, the match ignores case: `"start_year"` finds `START_YEAR`. The data frame
you get back has the real column names of the table. The SQL in `filter` and in
`query_result()` also ignores case. If a name is not found, the error lists the real
column names.

```r
need <- c("cg_cohort_count")
missing <- setdiff(need, list_result_tables()$table)
if (length(missing)) {
  stop("This result does not have the table(s): ", paste(missing, collapse = ", "),
       ". Run print(list_result_tables()) to see what it has.")
}

big_cohorts <- get_result_table(
  "cg_cohort_count",
  columns = c("cohort_id", "cohort_subjects"),
  filter = "cohort_subjects > 100",
  limit = 20
)
print(big_cohorts)
```

### `query_result()`

Runs one read-only SQL query and returns a data frame. Only reads are allowed.

```r
need <- c("cg_cohort_count")
missing <- setdiff(need, list_result_tables()$table)
if (length(missing)) {
  stop("This result does not have the table(s): ", paste(missing, collapse = ", "),
       ". Run print(list_result_tables()) to see what it has.")
}

totals <- query_result("
  SELECT database_id, COUNT(*) AS cohorts, SUM(cohort_subjects) AS subjects
  FROM cg_cohort_count
  GROUP BY database_id
")
print(totals)
```

### `result_connection()`

Returns the database connection, for people who like `DBI`. It stays valid until the
next `load_result()` or a kernel restart.

```r
need <- c("cg_cohort_count")
missing <- setdiff(need, list_result_tables()$table)
if (length(missing)) {
  stop("This result does not have the table(s): ", paste(missing, collapse = ", "),
       ". Run print(list_result_tables()) to see what it has.")
}

con <- result_connection()
print(DBI::dbGetQuery(con, "SELECT COUNT(*) AS cohorts FROM cg_cohort_count"))
```

## Worked example: cohort counts and incidence

This example loads a result, then draws two charts. One shows how many people are
in each cohort. The other shows the incidence rate over the years. Run the cells from
top to bottom. Change `my-results.zip` to the name of your result.

### Cell 1: load the result and list its tables

```r
library(rD2E)
load_result("my-results.zip")
print(list_result_tables())
```

### Cell 2: read the cohort counts

The table `cg_cohort_count` comes from the Cohort Generator module.

```r
need <- c("cg_cohort_count")
missing <- setdiff(need, list_result_tables()$table)
if (length(missing)) {
  stop("This result does not have the table(s): ", paste(missing, collapse = ", "),
       ". Run print(list_result_tables()) to see what it has.")
}

cohort_counts <- get_result_table("cg_cohort_count")
print(cohort_counts)
```

### Cell 3: read the incidence data

The table `ci_incidence_summary` comes from the Cohort Incidence module. The code reads
the rows for all genders that have a year and a rate, and drops the rows with no rate.
It does not assume which cohort ids exist: it takes the lowest target cohort id and the
lowest time-at-risk id that have rates. Column names in this table may be upper case.
`get_result_table()` ignores case when you pick columns, and `tolower()` below makes
the names lower case, so the rest of the code works for any result.

```r
need <- c("ci_incidence_summary")
missing <- setdiff(need, list_result_tables()$table)
if (length(missing)) {
  stop("This result does not have the table(s): ", paste(missing, collapse = ", "),
       ". Run print(list_result_tables()) to see what it has.")
}

rates <- get_result_table(
  "ci_incidence_summary",
  columns = c("target_cohort_definition_id", "tar_id", "start_year", "incidence_rate_p100py"),
  filter = paste(
    "(gender_name = '' OR gender_name IS NULL)",
    "AND start_year IS NOT NULL AND incidence_rate_p100py IS NOT NULL"
  )
)
names(rates) <- tolower(names(rates))
if (nrow(rates) == 0) {
  stop("No incidence rates were found in ci_incidence_summary (all rates are empty). ",
       "Run print(describe_result_table(\"ci_incidence_summary\")) to look at the data.")
}

target_id <- min(rates$target_cohort_definition_id)
tar_id <- min(rates$tar_id[rates$target_cohort_definition_id == target_id])
incidence <- rates[
  rates$target_cohort_definition_id == target_id & rates$tar_id == tar_id,
  c("start_year", "incidence_rate_p100py")
]
cat("Target cohort id:", target_id, "- time at risk id:", tar_id, "\n")
print(head(incidence, 10))
```

### Cell 4: bar chart of cohort counts

```r
need <- c("cg_cohort_count")
missing <- setdiff(need, list_result_tables()$table)
if (length(missing)) {
  stop("This result does not have the table(s): ", paste(missing, collapse = ", "),
       ". Run print(list_result_tables()) to see what it has.")
}

library(ggplot2)

cohort_counts <- get_result_table("cg_cohort_count")
cohort_plot <- ggplot(cohort_counts, aes(x = factor(cohort_id), y = cohort_subjects)) +
  geom_col() +
  labs(x = "Cohort id", y = "Subjects", title = "Subjects per cohort") +
  theme_minimal()
print(cohort_plot)
```

### Cell 5: line chart of incidence rate

This cell draws the data from cell 3, so run cell 3 first.

```r
if (!exists("incidence") || nrow(incidence) == 0) {
  stop("There is no incidence data to draw. Run cell 3 first.")
}

library(ggplot2)

incidence_plot <- ggplot(incidence, aes(x = start_year, y = incidence_rate_p100py)) +
  geom_line() +
  labs(x = "Year", y = "Incidence rate per 100 person-years",
       title = paste("Incidence rate by year, target cohort", target_id)) +
  theme_minimal()
print(incidence_plot)
```

## If something goes wrong

- "No result is loaded": run your load cell again. This happens after a kernel restart.
- "not available in this browser": download the result again in **Studies → Results**.
- "This result does not have the table(s)": the result was made without that module.
  Run `print(list_result_tables())` to see which tables it has.
- "Unknown column": check the spelling. Case does not matter, and the error lists the
  real column names of the table.
- "No incidence rates were found": the table has no rows with a rate. Some results have
  empty rates for some cohorts.
- A "skipped" warning when you load a result: some files could not be read. The warning
  gives the path of each file inside the result. If two files have the same name in
  different folders, the first one is loaded and the others are skipped.
