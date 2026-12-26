# Only invoked for our own private, freshly generated Strategus exports.
# Never attach uploaded DuckDB databases or execute SQL from a study archive.
addNetworkTable <- function(connection, path) {
  table <- sub("\\.csv$", "", basename(path))
  schema <- utils::read.csv(file.path(dirname(path), "resultsDataModelSpecification.csv"),
                            colClasses = "character", check.names = FALSE)
  cols <- names(utils::read.csv(path, nrows = 0L, check.names = FALSE))
  ensure(grepl("^[A-Za-z][A-Za-z0-9_]*$", table) && length(cols) > 0 &&
           all(grepl("^[A-Za-z][A-Za-z0-9_]*$", cols)) && !anyDuplicated(tolower(cols)),
         "Invalid table or column name")
  schema <- schema[schema$table_name == table, ]
  types <- tolower(schema$data_type[match(cols, schema$column_name)])
  ensure(length(types) == length(cols) &&
           all(types %in% c("int", "integer", "bigint", "smallint", "varchar", "text", "date",
                            "timestamp", "float", "double", "double precision", "real", "boolean")),
         "Missing or unsupported Strategus column type")
  # Honour the model even for empty tables and numeric-looking text identifiers.
  fields <- paste(sprintf("'%s':'VARCHAR'", cols), collapse = ",")
  selections <- vapply(seq_along(cols), function(i) {
    id <- DBI::dbQuoteIdentifier(connection, cols[i])
    type <- types[i]
    if (type %in% c("text", "varchar")) return(as.character(id))
    value <- sprintf("nullif(%s, 'NA')", id)
    # CohortGenerator serializes is_subset as an R logical in an int column.
    if (type %in% c("int", "integer", "bigint", "smallint")) {
      value <- sprintf("CASE %s WHEN 'TRUE' THEN '1' WHEN 'FALSE' THEN '0' ELSE %s END", id, value)
    }
    sprintf("CAST(%s AS %s) AS %s", value, type, id)
  }, character(1))
  sql <- sprintf(paste0("CREATE TABLE %s AS SELECT %s FROM read_csv(%s, header=true, ",
                        "auto_detect=false, delim=',', quote='\"', escape='\"', columns={%s})"),
                 DBI::dbQuoteIdentifier(connection, table), paste(selections, collapse = ","),
                 DBI::dbQuoteString(connection, path), fields)
  DBI::dbExecute(connection, sql)
}

writeDatabase <- function(db, tables) {
  connection <- DBI::dbConnect(duckdb::duckdb(), dbdir = db)
  on.exit(DBI::dbDisconnect(connection, shutdown = TRUE))
  for (path in tables) addNetworkTable(connection, path)
}

networkExport <- function(root, modules) {
  source <- file.path(root, "results")
  paths <- collectFiles(source)
  safePaths(paths)
  tables <- paths[basename(paths) != "resultsDataModelSpecification.csv"]
  ensure(all(endsWith(tables, ".csv")) && all(modules %in% dirname(tables)),
         "Network export requires per-module CSV tables")
  db <- file.path(root, "results.db")
  writeDatabase(db, file.path(source, tables))
  target <- file.path(root, "network")
  ensure(dir.create(target), "Cannot stage Network database")
  input <- file(db, "rb")
  on.exit(close(input))
  output <- gzfile(file.path(target, "results.db.gz"), "wb")
  on.exit(close(output), add = TRUE)
  repeat {
    block <- readBin(input, "raw", 1048576)
    if (!length(block)) break
    writeBin(block, output)
  }
  target
}
