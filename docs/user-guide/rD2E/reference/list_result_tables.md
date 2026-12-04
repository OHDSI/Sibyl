# list_result_tables()

List the tables of the loaded result, with the module each one comes from and its number of rows.

## Usage

```r
list_result_tables()
```

## Arguments

None. Load a result first with [load_result()](load_result.md).

## Value

A data frame with one row per table, ordered by module, then by table name:

| Column | Contents |
|---|---|
| `table` | The table name. Use it exactly as written here in the other helpers: upper and lower case matter. |
| `module` | The Strategus module the table comes from (see below) |
| `rows` | The number of rows |

The module is taken from the start of the table name:

| Table name starts with | Module |
|---|---|
| `cg_` | Cohort generator |
| `ci_` | Cohort incidence |
| `c_` | Characterization |
| `cd_` | Cohort diagnostics |
| `cm_` | Cohort method |
| `sccs_` | Self-controlled case series |
| `plp_` | Patient-level prediction |
| `es_` | Evidence synthesis |
| `tp_` | Treatment patterns |
| anything else | Other |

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

## Examples

```r
# A result with more than 20 tables shows only the first 10. Show them all:
print(list_result_tables(), n = 100)
```

```r
# Only the tables of one module
tables <- list_result_tables()
print(tables[tables$module == "Cohort incidence", ])

# Check that the table you need is there
print("ci_incidence_summary" %in% tables$table)
```

## See also

- [describe_result_table()](describe_result_table.md) to look at one table
- [get_result_table()](get_result_table.md) to read one table
- [Exploring results](../guides/exploring-results.md)
