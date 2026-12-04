# rD2E user guide

rD2E connects R code in the D2E notebook to D2E. With it you can load cohort definitions from ATLAS, create new ones, and submit a Strategus analysis specification to run on a D2E dataset. When a run has results, you can explore them in the notebook too.

## Where it works

- In **R cells** of the D2E notebook (ATLAS → **Studies** → open or create a notebook).
- It is loaded for you. You don't need to install anything. `library(rD2E)` is accepted but not required.
- R's built-in help (`?get_cohort_definition_set`) is not available for rD2E. This guide is the reference.

## The four functions

| Function | What it does |
|---|---|
| [`get_cohort_definition_set()`](reference/get_cohort_definition_set.md) | Load cohort definitions from ATLAS by ID |
| [`create_cohort_definition()`](reference/create_cohort_definition.md) | Create a new cohort definition in ATLAS |
| [`create_options()`](reference/create_options.md) | Choose the dataset and result settings for a run |
| [`run_strategus_flow()`](reference/run_strategus_flow.md) | Submit an analysis specification to D2E |

## Results helpers

Seven more functions let you explore the results of a Strategus run in R.

| Function | What it does |
|---|---|
| [`list_results()`](reference/list_results.md) | List the results you can explore |
| [`load_result()`](reference/load_result.md) | Load one result into the notebook |
| [`list_result_tables()`](reference/list_result_tables.md) | List the tables of the loaded result |
| [`describe_result_table()`](reference/describe_result_table.md) | Show the columns and first rows of a table |
| [`get_result_table()`](reference/get_result_table.md) | Read a table into a data frame |
| [`query_result()`](reference/query_result.md) | Run a read-only SQL query on the loaded result |
| [`result_connection()`](reference/result_connection.md) | Get the database connection, for DBI users |

## How they fit together

```
ATLAS cohort IDs
   → get_cohort_definition_set()      load the cohorts
   → build the analysis specification  (Strategus functions)
   → create_options()                  pick the dataset, name the results
   → run_strategus_flow()              submit; returns a flow run ID
```

Exploring results:

```
Result downloaded in Studies → Results
   → list_results()                    find the result
   → load_result()                     load it into the notebook
   → list_result_tables()              see which tables it has
   → describe_result_table()           look at one table
   → get_result_table() / query_result()   read data into R
   → your own R code                   tables and charts
```

## Contents

- [Getting started](getting-started.md): a complete example, start to finish
- Reference: [get_cohort_definition_set](reference/get_cohort_definition_set.md) · [create_cohort_definition](reference/create_cohort_definition.md) · [create_options](reference/create_options.md) · [run_strategus_flow](reference/run_strategus_flow.md)
- Results reference: [list_results](reference/list_results.md) · [load_result](reference/load_result.md) · [list_result_tables](reference/list_result_tables.md) · [describe_result_table](reference/describe_result_table.md) · [get_result_table](reference/get_result_table.md) · [query_result](reference/query_result.md) · [result_connection](reference/result_connection.md)
- Guides: [Working with cohorts](guides/working-with-cohorts.md) · [Submitting a study](guides/submitting-a-study.md) · [Exploring results](guides/exploring-results.md) · [Troubleshooting](guides/troubleshooting.md)
