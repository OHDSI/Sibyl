# rD2EResults.R
# Explore Strategus results from R cells (specs/001-notebook-results-exploration).
#
# Sourced after rD2E.R, so .rD2E_GET and the other .rD2E_* helpers are available.
# Contract: specs/001-notebook-results-exploration/contracts/rd2e-results-api.md
#
# Kernel-side inputs (the only things this file depends on besides TREX__* env vars):
#   /d2e/results/<id>          one browser-library file per stored result (WebR mount)
#   /d2e/results-index.json    [{id, name, size, addedAt}] describing the mounted files
# Both paths are overridable with options(rD2E.results_dir=, rD2E.results_index=) so the
# functions can be tested in native R (tests/r/rD2EResults.test.R).
#
# Schema delivery: the VARCHAR coercion needs the OHDSI schema CSVs. Inside WebR they
# cannot be read from disk, so the bootstrap defines a global named character vector
# `.rD2E_schema_text` (names = schema file base names, values = CSV text) BEFORE sourcing
# this file. When it does not exist, the CSVs are read from a directory instead:
# options(rD2E.schema_dir=) or, by default, src/kernels/schemas next to this file.
#
# Database: one in-memory DuckDB per session. Connection creation is isolated in
# .rD2E_db_open() / .rD2E_db_close(); options(rD2E.backend = "sqlite") (or DuckDB not being
# installed while RSQLite is) switches CSV archives to RSQLite, in which case .db / .db.gz
# files fail with a clear message. The WebR bootstrap installs tibble, DBI and duckdb (not
# RSQLite).
#
# WebR notes: no system calls, tempdir()-based paths, every extracted CSV is deleted right
# after it has been written to the database, and a ZIP is copied from the (slow) result
# mount to a temporary file for extraction and removed afterwards.

options(cli.num_colors = 1)   # printed tibbles are plain text in cell output (no ANSI)

# =============================================================================
# State and shared internals
# =============================================================================

# State of the (single) loaded result. States: none (con is NULL) -> loaded.
# Fields: id, name, format ("zip-csv" | "duckdb"), con, drv, backend, tables (tibble:
# table, module, rows), skipped (data.frame: file, reason), loadedAt, tmp_files
# (temporary files that must outlive the load, e.g. a gunzipped .db), varchar_map and schema_map (caches).
if (!exists(".rD2E_results", inherits = FALSE)) {
  .rD2E_results <- new.env(parent = emptyenv())
}

# Directory of this file when it is source()d natively; used to find src/kernels/schemas.
.rD2E_results_script_dir <- local({
  d <- NULL
  for (i in rev(seq_len(sys.nframe()))) {
    of <- tryCatch(get0("ofile", envir = sys.frame(i), inherits = FALSE), error = function(e) NULL)
    if (is.character(of) && length(of) == 1L && file.exists(of)) {
      d <- dirname(normalizePath(of))
      break
    }
  }
  d
})

.rD2E_or <- function(x, y) if (is.null(x) || length(x) == 0L) y else x

# SQL identifier, always quoted ("" doubles an embedded quote). DBI::dbQuoteIdentifier leaves
# names such as 1abc unquoted, which the parser then rejects. Valid for DuckDB and SQLite.
.rD2E_qi <- function(x) paste0("\"", gsub("\"", "\"\"", as.character(x), fixed = TRUE), "\"")

.rD2E_results_dir <- function() {
  getOption("rD2E.results_dir", "/d2e/results")
}

.rD2E_results_index <- function() {
  getOption("rD2E.results_index", "/d2e/results-index.json")
}

.rD2E_require_loaded <- function() {
  con <- .rD2E_results$con
  if (!is.null(con) && !isTRUE(tryCatch(DBI::dbIsValid(con), error = function(e) FALSE))) {
    .rD2E_drop_result()   # the connection was closed behind our back
    con <- NULL
  }
  if (is.null(con)) {
    stop("No result is loaded. Run load_result(\"<name>\") first — see list_results().",
         call. = FALSE)
  }
  invisible(TRUE)
}

# Module of each result table, from its name prefix. The longest matching prefix wins
# (cg_/ci_/cd_/cm_ are all distinct from c_, but the rule keeps it safe if a shorter
# prefix ever becomes a prefix of a longer one). Anything else is "Other".
#
# tp_ (TreatmentPatterns) is not listed in data-model.md. The viewer (app.R) has no module,
# schema or table-prefix setting for it; it only appears in the list of prefixes stripped
# when looking up schema columns. The reference archive contains ten tp_* tables, and
# grouping them under "Other" would hide them, so they get their own module. The other
# prefixes in app.R's strip list (dd_, pv_, i_, pf_) occur in no known result and stay "Other".
.rD2E_module_prefixes <- c(
  cg_   = "Cohort generator",
  ci_   = "Cohort incidence",
  c_    = "Characterization",
  cd_   = "Cohort diagnostics",
  cm_   = "Cohort method",
  sccs_ = "Self-controlled case series",
  plp_  = "Patient-level prediction",
  es_   = "Evidence synthesis",
  tp_   = "Treatment patterns"
)

.rD2E_table_module <- function(table) {
  prefixes <- names(.rD2E_module_prefixes)
  vapply(table, function(t) {
    hit <- prefixes[startsWith(t, prefixes)]
    if (!length(hit)) return("Other")
    .rD2E_module_prefixes[[hit[which.max(nchar(hit))]]]
  }, character(1), USE.NAMES = FALSE)
}

.rD2E_format_size <- function(bytes) {
  vapply(as.numeric(bytes), function(b) {
    if (is.na(b)) return(NA_character_)
    if (b < 1024) return(sprintf("%d B", as.integer(b)))
    units <- c("KB", "MB", "GB", "TB")
    i <- 0L
    while (b >= 1024 && i < length(units)) {
      b <- b / 1024
      i <- i + 1L
    }
    sprintf("%.1f %s", b, units[i])
  }, character(1), USE.NAMES = FALSE)
}

.rD2E_stop_load <- function(name, reason) {
  stop(sprintf("Could not read \"%s\": %s", name, reason), call. = FALSE)
}

# =============================================================================
# Schema (VARCHAR coercion, ported from shinylive-app/app.R .varchar_cols_for_table)
# =============================================================================

.rD2E_schema_dir <- function() {
  d <- getOption("rD2E.schema_dir")
  if (!is.null(d)) return(if (dir.exists(d)) d else NULL)
  cands <- c(
    if (!is.null(.rD2E_results_script_dir)) file.path(.rD2E_results_script_dir, "schemas"),
    file.path("src", "kernels", "schemas"),
    file.path("plugins", "notebook-plugin", "src", "kernels", "schemas")
  )
  for (cand in cands) if (dir.exists(cand)) return(cand)
  NULL
}

# Named character vector: base name -> CSV text. WebR: .rD2E_schema_text; native: files.
.rD2E_schema_sources <- function() {
  vec <- get0(".rD2E_schema_text", envir = globalenv(), inherits = FALSE)
  if (is.character(vec) && length(vec) > 0L) {
    nm <- .rD2E_or(names(vec), paste0("schema", seq_along(vec)))
    return(stats::setNames(as.character(vec), sub("\\.csv$", "", nm, ignore.case = TRUE)))
  }
  dir <- .rD2E_schema_dir()
  if (is.null(dir)) return(character())
  files <- list.files(dir, pattern = "\\.csv$", full.names = TRUE)
  stats::setNames(
    vapply(files, function(f) paste(readLines(f, warn = FALSE), collapse = "\n"), character(1),
           USE.NAMES = FALSE),
    sub("\\.csv$", "", basename(files), ignore.case = TRUE))
}

# Schema bookkeeping, same rules as app.R: files in name order, schema table names get the
# module prefix of their file (cd.csv declares "cohort", the data has "cd_cohort"), the first
# definition of a final table name wins, columns are recorded under the declared (bare)
# table name. Result: list(table name as declared -> data.frame(column, type)), `type` being
# the declared data_type, trimmed and in lower case (e.g. "varchar(20)", "bigint").
.rD2E_build_schema_map <- function(sources) {
  prefix_for <- function(nm) {
    switch(nm, cd = "cd_", osm_cd = "cd_", cm = "cm_", cg = "cg_", plp = "plp_",
           c = "c_", sccs = "sccs_", ci = "ci_", "")
  }
  shared_unprefixed <- c("database_meta_data", "database")
  created <- character()
  map <- list()
  if (length(sources) == 0L) return(map)
  for (nm in sort(names(sources), method = "radix")) {
    spec <- tryCatch(utils::read.csv(text = sources[[nm]], stringsAsFactors = FALSE),
                     error = function(e) NULL)
    if (is.null(spec) || !all(c("table_name", "column_name", "data_type") %in% names(spec))) next
    prefix <- prefix_for(nm)
    for (tbl0 in unique(spec$table_name)) {
      tbl <- if (nzchar(prefix) && !startsWith(tbl0, prefix) && !(tbl0 %in% shared_unprefixed)) {
        paste0(prefix, tbl0)
      } else {
        tbl0
      }
      if (tbl %in% created) next
      cols <- spec[spec$table_name == tbl0, ]
      map[[tbl0]] <- data.frame(column = as.character(cols$column_name),
                                type = tolower(trimws(as.character(cols$data_type))),
                                stringsAsFactors = FALSE)
      created <- c(created, tbl)
    }
  }
  map
}

.rD2E_is_varchar_type <- function(type) grepl("^(varchar|text|char|string)", type)

# table name (as declared in the schema file) -> VARCHAR column names.
.rD2E_build_varchar_map <- function(sources) {
  lapply(.rD2E_build_schema_map(sources), function(d) d$column[.rD2E_is_varchar_type(d$type)])
}

# Fills both caches: varchar_map (declared VARCHAR columns) and schema_map (all declared types).
.rD2E_load_schema_maps <- function() {
  if (is.null(.rD2E_results$varchar_map) || is.null(.rD2E_results$schema_map)) {
    src <- .rD2E_schema_sources()
    if (length(src) == 0L) {
      warning("no result schema definitions found; identifier columns may be typed differently ",
              "depending on the result file format", call. = FALSE)
    }
    sm <- .rD2E_build_schema_map(src)
    .rD2E_results$schema_map <- sm
    .rD2E_results$varchar_map <- lapply(sm, function(d) d$column[.rD2E_is_varchar_type(d$type)])
  }
  invisible()
}

.rD2E_varchar_map <- function() {
  .rD2E_load_schema_maps()
  .rD2E_results$varchar_map
}

# Entry of a per-table map for a table of the data. CSV names carry the OHDSI module prefix,
# the schema files do not: try the bare name too.
.rD2E_lookup_table <- function(map, tbl) {
  v <- map[[tbl]]
  if (!is.null(v)) return(v)
  for (p in c("cd_", "cg_", "ci_", "cm_", "c_", "dd_", "es_", "plp_", "pv_", "sccs_",
              "i_", "tp_", "pf_")) {
    if (startsWith(tbl, p)) {
      v <- map[[substring(tbl, nchar(p) + 1L)]]
      if (!is.null(v)) return(v)
    }
  }
  NULL
}

.rD2E_varchar_cols_for_table <- function(tbl) {
  v <- .rD2E_lookup_table(.rD2E_varchar_map(), tbl)
  if (is.null(v)) character(0) else v
}

# Declared schema of a table: data.frame(column, type), or NULL when no schema declares it.
.rD2E_schema_for_table <- function(tbl) {
  .rD2E_load_schema_maps()
  .rD2E_lookup_table(.rD2E_results$schema_map, tbl)
}

# =============================================================================
# Browser library index and backend list
# =============================================================================

.rD2E_empty_index <- function() {
  data.frame(id = character(), name = character(), size = numeric(), addedAt = numeric(),
             stringsAsFactors = FALSE)
}

# TRUE for ids that are a plain file name: not empty, not "." / "..", no path separator.
.rD2E_safe_id <- function(id) {
  id <- as.character(id)
  !is.na(id) & nzchar(id) & !(id %in% c(".", "..")) & !grepl("[/\\\\]", id) & basename(id) == id
}

# Index of the mounted browser library; empty when there is no (readable) index.
.rD2E_read_index <- function() {
  path <- .rD2E_results_index()
  if (!file.exists(path)) return(.rD2E_empty_index())
  x <- tryCatch(
    jsonlite::fromJSON(paste(readLines(path, warn = FALSE), collapse = "\n"),
                       simplifyVector = TRUE),
    error = function(e) NULL)
  if (!is.data.frame(x) || nrow(x) == 0L || !all(c("id", "name") %in% names(x))) {
    return(.rD2E_empty_index())
  }
  # An id becomes a file name under the results directory (same rule as isSafeId in
  # resultsMount.ts): a row whose id could point elsewhere is ignored.
  x <- x[.rD2E_safe_id(x$id), , drop = FALSE]
  if (nrow(x) == 0L) return(.rD2E_empty_index())
  data.frame(
    id = as.character(x$id),
    name = as.character(x$name),
    size = as.numeric(.rD2E_or(x$size, NA_real_)),
    addedAt = as.numeric(.rD2E_or(x$addedAt, NA_real_)),
    stringsAsFactors = FALSE)
}

.rD2E_parse_time <- function(x) {
  if (is.numeric(x)) return(as.POSIXct(x / 1000, origin = "1970-01-01", tz = "UTC"))
  x <- as.character(x)
  x <- sub("Z$", "", x)
  x <- sub("[+-]00:?00$", "", x)
  x <- sub("T", " ", x, fixed = TRUE)
  x <- sub("\\.[0-9]+$", "", x)
  as.POSIXct(x, tz = "UTC", format = "%Y-%m-%d %H:%M:%S")
}

.rD2E_results_tibble <- function(name, size, added, available, id) {
  o <- order(as.numeric(added), decreasing = TRUE, method = "radix")
  tibble::tibble(
    name = as.character(name)[o],
    size = .rD2E_format_size(size)[o],
    added = added[o],
    available = as.logical(available)[o],
    id = as.character(id)[o])
}

# Rows of the backend results service (list of objects), NULL when unreachable.
.rD2E_backend_results <- function() {
  host <- Sys.getenv("TREX__ENDPOINT_URL")
  token <- Sys.getenv("TREX__AUTHORIZATION_TOKEN")
  res <- tryCatch({
    if (!nzchar(host)) stop("TREX__ENDPOINT_URL is not set")
    .rD2E_GET(paste0(sub("/+$", "", host), "/strategus/results"),
              headers = list(Authorization = paste0("Bearer ", token)))
  }, error = function(e) e)
  if (inherits(res, "error") || !is.list(res)) {
    detail <- if (inherits(res, "error")) paste0(" (", conditionMessage(res), ")") else ""
    warning("could not reach the results service; showing results available in this browser ",
            "— reconnect the kernel if your session expired", detail, call. = FALSE)
    return(NULL)
  }
  res
}

# =============================================================================
# list_results()
# =============================================================================

list_results <- function() {
  local <- .rD2E_read_index()
  remote <- .rD2E_backend_results()

  if (is.null(remote)) {
    return(.rD2E_results_tibble(local$name, local$size, .rD2E_parse_time(local$addedAt),
                                rep(TRUE, nrow(local)), local$id))
  }

  field <- function(r, key) {
    v <- r[[key]]
    if (is.null(v) || length(v) != 1L) NA else v
  }
  ids <- vapply(remote, function(r) as.character(field(r, "id")), character(1))
  names_ <- vapply(remote, function(r) {
    n <- field(r, "name")
    if (is.na(n) || !nzchar(n)) n <- field(r, "fileName")
    as.character(n)
  }, character(1))
  sizes <- vapply(remote, function(r) as.numeric(field(r, "fileSize")), numeric(1))
  added <- if (length(remote)) {
    .rD2E_parse_time(vapply(remote, function(r) as.character(field(r, "createdAt")), character(1)))
  } else {
    as.POSIXct(numeric(0), origin = "1970-01-01", tz = "UTC")
  }
  .rD2E_results_tibble(names_, sizes, added, ids %in% local$id, ids)
}

# =============================================================================
# Result resolution
# =============================================================================

.rD2E_not_in_browser <- function(name) {
  stop(sprintf("Result \"%s\" is %s; download it in Studies → Results first.",
               name, "not available in this browser"), call. = FALSE)
}

# Indices of `candidates` matching `name`: exact; else ignoring case; else ignoring case and
# a trailing .zip / .db / .db.gz on both sides; else the name as Studies -> Results displays
# it (extension dropped, every run of "_" / "-" shown as one space; compared ignoring case and
# repeated spaces). The first rule that matches anything wins, so an exact stored name is never
# made ambiguous by a rule further down.
.rD2E_match_name <- function(candidates, name) {
  strip <- function(x) sub("\\.(db\\.gz|zip|db)$", "", tolower(x))
  # Mirrors displayName() in plugins/studies/src/views/ResultsTab.vue
  shown <- function(x) trimws(gsub("\\s+", " ", gsub("[_-]+", " ", strip(x))))
  rules <- list(
    candidates == name,
    tolower(candidates) == tolower(name),
    strip(candidates) == strip(name),
    shown(candidates) == shown(name))
  for (m in rules) {
    hit <- which(!is.na(m) & m)
    if (length(hit)) return(hit)
  }
  integer()
}

# Resolve to exactly one result that is in this browser:
# list(id, name, path). `id` bypasses name matching.
.rD2E_resolve_result <- function(name = NULL, id = NULL) {
  local <- .rD2E_read_index()
  as_target <- function(i) {
    list(id = local$id[i], name = local$name[i],
         path = file.path(.rD2E_results_dir(), local$id[i]))
  }

  if (!is.null(id)) {
    if (!is.character(id) || length(id) != 1L || is.na(id) || !nzchar(id)) {
      stop("`id` must be a single result id. See list_results().", call. = FALSE)
    }
    hit <- which(local$id == id)
    if (length(hit)) return(as_target(hit[1]))
    rows <- list_results()
    if (id %in% rows$id) .rD2E_not_in_browser(rows$name[rows$id == id][1])
    stop(sprintf("No result has id \"%s\". See list_results().", id), call. = FALSE)
  }

  if (is.null(name)) {
    stop("`name` is required (or pass `id`). See list_results().", call. = FALSE)
  }
  if (!is.character(name) || length(name) != 1L || is.na(name) || !nzchar(name)) {
    stop("`name` must be a single string, as shown by list_results().", call. = FALSE)
  }

  rows <- list_results()
  hits <- .rD2E_match_name(rows$name, name)
  if (length(hits) == 0L) {
    stop(sprintf("No result matches \"%s\". See list_results() for the available results.", name),
         call. = FALSE)
  }
  if (length(hits) > 1L) {
    lines <- vapply(hits, function(i) {
      sprintf("  - \"%s\"  added %s  id %s%s", rows$name[i],
              format(rows$added[i], "%Y-%m-%d %H:%M UTC", tz = "UTC"), rows$id[i],
              if (isTRUE(rows$available[i])) "" else "  (not in this browser)")
    }, character(1))
    stop(sprintf(paste0("\"%s\" matches %d results, so nothing was loaded. ",
                        "Pick one by id, e.g. load_result(id = \"%s\"):\n%s"),
                 name, length(hits), rows$id[hits[1]], paste(lines, collapse = "\n")),
         call. = FALSE)
  }
  if (!isTRUE(rows$available[hits])) .rD2E_not_in_browser(rows$name[hits])
  hit <- which(local$id == rows$id[hits])
  if (length(hit)) as_target(hit[1]) else .rD2E_not_in_browser(rows$name[hits])
}

# =============================================================================
# Database connection (one small place to swap the engine)
# =============================================================================

.rD2E_db_backend <- function() {
  b <- getOption("rD2E.backend")
  if (!is.null(b)) return(b)
  if (requireNamespace("duckdb", quietly = TRUE)) return("duckdb")
  # The kernel bootstrap installs duckdb when it connects; RSQLite is never installed by it.
  if (requireNamespace("RSQLite", quietly = TRUE)) return("sqlite")
  stop("DuckDB is not installed in this session, so results cannot be loaded. It is installed ",
       "when the kernel starts: reconnect the kernel, or run webr::install(\"duckdb\") in a cell.",
       call. = FALSE)
}

# A fresh in-memory database: list(con, drv, backend).
.rD2E_db_open <- function() {
  backend <- .rD2E_db_backend()
  if (identical(backend, "duckdb")) {
    drv <- duckdb::duckdb(dbdir = ":memory:")
    con <- DBI::dbConnect(drv)
  } else {
    drv <- RSQLite::SQLite()
    con <- DBI::dbConnect(drv, ":memory:")
  }
  list(con = con, drv = drv, backend = backend)
}

.rD2E_db_close <- function(h) {
  if (is.null(h) || is.null(h$con)) return(invisible())
  tryCatch(if (DBI::dbIsValid(h$con)) DBI::dbDisconnect(h$con), error = function(e) NULL)
  if (identical(h$backend, "duckdb")) {
    tryCatch(duckdb::duckdb_shutdown(h$drv), error = function(e) NULL)
  }
  invisible()
}

# Forget the loaded result: close the database, delete temporary files, reset the state.
.rD2E_drop_result <- function() {
  e <- .rD2E_results
  .rD2E_db_close(list(con = e$con, drv = e$drv, backend = e$backend))
  for (f in e$tmp_files) unlink(f)
  for (field in c("id", "name", "format", "con", "drv", "backend", "tables", "skipped", "loadedAt")) {
    assign(field, NULL, envir = e)
  }
  e$tmp_files <- character()
  invisible()
}

# =============================================================================
# Loaders
# =============================================================================

# "zip-csv" | "duckdb" (plain) | "duckdb-gz" by the stored name, as the viewer does.
.rD2E_detect_format <- function(name) {
  n <- tolower(name)
  if (grepl("\\.db\\.gz$", n)) "duckdb-gz" else if (grepl("\\.db$", n)) "duckdb" else "zip-csv"
}

# An all-NA column of NA of the type the schema declares (VARCHAR when nothing is known):
# read.csv gives every empty column the logical type, which would become BOOLEAN. There is
# nothing in the column to lose, so only the type is decided here.
.rD2E_empty_column <- function(n, declared) {
  base <- sub("\\(.*$", "", if (is.na(declared)) "" else declared)
  switch(base,
    int = , integer = , smallint = , tinyint = , bigint = rep(NA_integer_, n),
    float = , double = , real = , numeric = , decimal = rep(NA_real_, n),
    date = rep(as.Date(NA), n),
    timestamp = , datetime = rep(as.POSIXct(NA, tz = "UTC"), n),
    boolean = , bool = rep(NA, n),
    rep(NA_character_, n))
}

.rD2E_read_csv_table <- function(path, table) {
  # check.names = FALSE: column names stay as they are in the file ("my col", "_x", "START_YEAR").
  df <- utils::read.csv(path, stringsAsFactors = FALSE, check.names = FALSE)
  nm <- names(df)
  nm[is.na(nm) | !nzchar(nm)] <- "column"
  names(df) <- make.unique(nm, sep = "_")

  # Declared columns are found ignoring case (real results mix lower and upper case names).
  schema <- .rD2E_schema_for_table(table)
  declared <- function(col) {
    if (is.null(schema)) return(NA_character_)
    i <- match(tolower(col), tolower(schema$column))
    if (is.na(i)) NA_character_ else schema$type[i]
  }
  # Columns the OHDSI schema declares VARCHAR: read.csv would infer integers when every
  # row is numeric (e.g. calendar_year, database_id). The viewer's cohort_id /
  # cohort_definition_id alias duplication is deliberately not ported.
  vc_lower <- tolower(.rD2E_varchar_cols_for_table(table))
  for (col in names(df)) {
    x <- df[[col]]
    if (is.logical(x) && all(is.na(x))) {
      df[[col]] <- .rD2E_empty_column(length(x), declared(col))
    } else if (tolower(col) %in% vc_lower) {
      df[[col]] <- as.character(x)
    }
  }
  df
}

# Write one data frame as table `tbl`. DuckDB: register the data frame as a temporary view and
# CREATE TABLE AS SELECT from it; DBI::dbWriteTable is about 65 ms per table in WebR (11 s for
# the 167-table example archive), this takes about 5 ms per table (0.8 s) with the same column
# types (the data frame's R types map to the same DuckDB types either way). Other engines (the
# RSQLite fallback) keep dbWriteTable.
.rD2E_write_table <- function(con, tbl, df) {
  if (!inherits(con, "duckdb_connection")) {
    DBI::dbWriteTable(con, tbl, df)
    return(invisible())
  }
  view <- "d2e_register_tmp__"
  duckdb::duckdb_register(con, view, df)
  on.exit(tryCatch(duckdb::duckdb_unregister(con, view), error = function(e) NULL), add = TRUE)
  DBI::dbExecute(con, sprintf("CREATE TABLE %s AS SELECT * FROM %s",
                              .rD2E_qi(tbl), view))
  invisible()
}

# Archive of CSVs -> one table per CSV. Returns the skipped files (file, reason).
# The archive is first copied from `path` to a temporary file: `path` may be a WebR WORKERFS
# mount where every seek is a Blob read, which makes per-entry unzip() take 17 s for 167
# entries (0.06 s from a plain file). The copy and every extracted CSV are deleted after use
# (also on error): entries are extracted one at a time, so memory stays bounded by the copy
# plus one table.
.rD2E_load_zip <- function(con, path, name) {
  local_zip <- tempfile("d2e-zip-", fileext = ".zip")
  on.exit(unlink(local_zip), add = TRUE)
  if (!isTRUE(tryCatch(suppressWarnings(file.copy(path, local_zip, overwrite = TRUE)),
                       error = function(e) FALSE))) {
    .rD2E_stop_load(name, "the file could not be read from this browser's stored results")
  }

  listing <- tryCatch(utils::unzip(local_zip, list = TRUE, unzip = "internal"),
                      error = function(e) e, warning = function(w) w)
  if (inherits(listing, "condition")) {
    .rD2E_stop_load(name, paste0("not a readable ZIP archive (",
                                 gsub(local_zip, name, conditionMessage(listing), fixed = TRUE), ")"))
  }
  entries <- listing$Name
  entries <- entries[grepl("\\.csv$", entries, ignore.case = TRUE) &
                       !grepl("(^|/)(__MACOSX/|\\._)", entries)]
  if (length(entries) == 0L) {
    .rD2E_stop_load(name, "the archive contains no tables (no .csv files found)")
  }

  stage <- tempfile("d2e-result-")
  dir.create(stage)
  on.exit(unlink(stage, recursive = TRUE), add = TRUE)

  skipped_file <- character()
  skipped_reason <- character()
  seen <- character()        # lower-case table names taken so far ...
  seen_entry <- character()  # ... and the archive path of the file that holds each
  for (entry in entries) {
    base <- basename(entry)
    tbl <- gsub("[^A-Za-z0-9]", "_", sub("\\.csv$", "", base, ignore.case = TRUE))
    ok <- tryCatch({
      if (tolower(tbl) %in% seen) {
        stop(sprintf("same table name as %s, which was kept", seen_entry[[tolower(tbl)]]))
      }
      extracted <- suppressWarnings(
        utils::unzip(local_zip, files = entry, exdir = stage, junkpaths = TRUE, unzip = "internal"))
      if (length(extracted) != 1L || !file.exists(extracted)) stop("could not extract from the archive")
      df <- .rD2E_read_csv_table(extracted, tbl)
      .rD2E_write_table(con, tbl, df)
      seen <- c(seen, tolower(tbl))
      seen_entry[[tolower(tbl)]] <- entry
      NULL
    }, error = function(e) conditionMessage(e),
    finally = unlink(file.path(stage, base)))
    if (!is.null(ok)) {
      skipped_file <- c(skipped_file, entry)
      skipped_reason <- c(skipped_reason, ok)
    }
  }
  data.frame(file = skipped_file, reason = skipped_reason, stringsAsFactors = FALSE)
}

.rD2E_gunzip <- function(src, dest) {
  zin <- gzfile(src, "rb")
  on.exit(close(zin), add = TRUE)
  out <- file(dest, "wb")
  on.exit(close(out), add = TRUE)
  repeat {
    chunk <- readBin(zin, "raw", 8L * 1024L * 1024L)
    if (!length(chunk)) break
    writeBin(chunk, out)
  }
  invisible(dest)
}

# Binary database file: ATTACH it read-only and expose each table through a view in `main`,
# so the same unqualified names work for both result formats. Columns the OHDSI schema
# declares VARCHAR but the file stores with another type are cast in the view, so the
# column types are the same whatever format the result was stored in (FR-014, SC-005).
# Returns the skipped tables (file, reason).
.rD2E_attach_db <- function(con, path, name) {
  qpath <- gsub("'", "''", path, fixed = TRUE)
  tryCatch(
    DBI::dbExecute(con, sprintf("ATTACH '%s' AS result (READ_ONLY)", qpath)),
    error = function(e) {
      .rD2E_stop_load(name, paste0("not a readable DuckDB database file (",
                                   conditionMessage(e), ")"))
    })
  cols <- DBI::dbGetQuery(con, paste(
    "SELECT table_name, column_name, data_type FROM information_schema.columns",
    "WHERE table_catalog = 'result' AND table_schema = 'main'",
    "ORDER BY table_name, ordinal_position"))
  tables <- DBI::dbGetQuery(con, paste(
    "SELECT table_name FROM information_schema.tables",
    "WHERE table_catalog = 'result' AND table_schema = 'main'"))$table_name
  qi <- .rD2E_qi

  skipped_file <- character()
  skipped_reason <- character()
  for (tbl in tables) {
    res <- tryCatch({
      tc <- cols[cols$table_name == tbl, ]
      vc <- tolower(.rD2E_varchar_cols_for_table(tbl))
      cast <- tolower(tc$column_name) %in% vc & toupper(tc$data_type) != "VARCHAR"
      select <- if (any(cast)) {
        paste(ifelse(cast,
                     sprintf("CAST(%s AS VARCHAR) AS %s", qi(tc$column_name), qi(tc$column_name)),
                     qi(tc$column_name)), collapse = ", ")
      } else {
        "*"
      }
      DBI::dbExecute(con, sprintf("CREATE VIEW main.%s AS SELECT %s FROM result.main.%s",
                                  qi(tbl), select, qi(tbl)))
      NULL
    }, error = function(e) conditionMessage(e))
    if (!is.null(res)) {
      skipped_file <- c(skipped_file, tbl)
      skipped_reason <- c(skipped_reason, res)
    }
  }
  data.frame(file = skipped_file, reason = skipped_reason, stringsAsFactors = FALSE)
}

# Tables of the freshly loaded database with module and row count, ordered by module then
# table. A table whose rows cannot be counted is dropped from the list and reported skipped.
.rD2E_catalogue <- function(con) {
  qi <- .rD2E_qi
  tables <- if (inherits(con, "duckdb_connection")) {
    DBI::dbGetQuery(con, paste(
      "SELECT table_name FROM information_schema.tables",
      "WHERE table_catalog = current_database() AND table_schema = 'main'"))$table_name
  } else {
    DBI::dbListTables(con)
  }
  rows <- rep(NA_integer_, length(tables))
  skipped_file <- character()
  skipped_reason <- character()
  for (i in seq_along(tables)) {
    n <- tryCatch(
      DBI::dbGetQuery(con, sprintf("SELECT count(*) AS n FROM %s", qi(tables[i])))$n,
      error = function(e) conditionMessage(e))
    if (is.character(n)) {
      skipped_file <- c(skipped_file, tables[i])
      skipped_reason <- c(skipped_reason, n)
    } else {
      rows[i] <- suppressWarnings(as.integer(n))
    }
  }
  keep <- !is.na(rows) | !(tables %in% skipped_file)
  tables <- tables[keep]
  rows <- rows[keep]
  module <- .rD2E_table_module(tables)
  o <- order(module, tables, method = "radix")
  list(
    tables = tibble::tibble(table = tables[o], module = module[o], rows = rows[o]),
    skipped = data.frame(file = skipped_file, reason = skipped_reason, stringsAsFactors = FALSE))
}

# =============================================================================
# load_result()
# =============================================================================

load_result <- function(name, id = NULL) {
  target <- .rD2E_resolve_result(if (missing(name)) NULL else name, id)

  # From here on a failure or interrupt must leave no result at all: the previous
  # database is dropped first and the new one is published only when complete.
  .rD2E_drop_result()
  h <- NULL
  tmp_files <- character()
  published <- FALSE
  on.exit({
    if (!published) {
      .rD2E_db_close(h)
      for (f in tmp_files) unlink(f)
    }
  }, add = TRUE)

  if (!file.exists(target$path)) {
    .rD2E_stop_load(target$name, paste0("the file is missing from this browser's stored results: ",
                                        target$path))
  }

  format <- .rD2E_detect_format(target$name)
  h <- .rD2E_db_open()
  if (format != "zip-csv" && !identical(h$backend, "duckdb")) {
    .rD2E_stop_load(target$name, paste("database result files need DuckDB, which is not",
                                       "available in this session"))
  }

  skipped <- switch(format,
    "zip-csv" = .rD2E_load_zip(h$con, target$path, target$name),
    "duckdb" = .rD2E_attach_db(h$con, target$path, target$name),
    "duckdb-gz" = {
      db_path <- tempfile("d2e-result-", fileext = ".db")
      tmp_files <- c(tmp_files, db_path)
      tryCatch(.rD2E_gunzip(target$path, db_path), error = function(e) {
        .rD2E_stop_load(target$name, paste0("not a readable gzip file (", conditionMessage(e), ")"))
      })
      .rD2E_attach_db(h$con, db_path, target$name)
    })

  catalogue <- .rD2E_catalogue(h$con)
  skipped <- rbind(skipped, catalogue$skipped)
  if (nrow(catalogue$tables) == 0L) {
    detail <- if (nrow(skipped)) paste0(" (", nrow(skipped), " could not be read: ",
                                        skipped$reason[1], ")") else ""
    .rD2E_stop_load(target$name, paste0("the file contains no tables", detail))
  }

  .rD2E_lock_connection(h$con, h$backend)   # read-only from here on; see "Reading the loaded result"

  e <- .rD2E_results
  e$id <- target$id
  e$name <- target$name
  e$format <- if (format == "zip-csv") "zip-csv" else "duckdb"
  e$con <- h$con
  e$drv <- h$drv
  e$backend <- h$backend
  e$tables <- catalogue$tables
  e$skipped <- skipped
  e$loadedAt <- Sys.time()
  e$tmp_files <- tmp_files
  published <- TRUE

  if (nrow(skipped)) {
    warning(sprintf("%d table(s) could not be read and were skipped: %s", nrow(skipped),
                    paste0(skipped$file, " (", skipped$reason, ")", collapse = "; ")),
            call. = FALSE)
  }
  cat(sprintf("Loaded \"%s\": %d tables (%d skipped)\n", target$name, nrow(catalogue$tables),
              nrow(skipped)))
  invisible(list(name = target$name, id = target$id, format = e$format,
                 tables = nrow(catalogue$tables), skipped = tibble::as_tibble(skipped)))
}

# =============================================================================
# list_result_tables()
# =============================================================================

list_result_tables <- function() {
  .rD2E_require_loaded()
  .rD2E_results$tables
}

# =============================================================================
# Reading the loaded result: describe_result_table(), get_result_table(),
# query_result(), result_connection()
# =============================================================================
#
# Rules shared by these helpers:
#   * Table and column names given by the user are checked against the loaded catalogue
#     (table names exactly, column names ignoring case) BEFORE any SQL is built, and then always quoted (.rD2E_qi). Nothing a user
#     passes as a name ever reaches the database as SQL.
#   * `filter` (get_result_table) and `sql` (query_result) are user-written SQL, evaluated
#     against the user's own in-memory copy of the result. No escaping is attempted; database
#     errors are passed through with the helper's name (and the table) in front.
#   * Read-only. The loaded result must stay as it was loaded, whatever the user writes. Three
#     layers, because no single one is enough:
#       1. Statement check, before the database sees anything. query_result() accepts one
#          statement that starts with SELECT, WITH, FROM, VALUES, TABLE, SUMMARIZE, DESCRIBE,
#          SHOW or EXPLAIN (EXPLAIN only of such a statement), and a WITH statement may not
#          contain INSERT/UPDATE/DELETE/MERGE. Everything else (CREATE, INSERT, DROP, ATTACH,
#          COPY, EXPORT, SET, PRAGMA, INSTALL, COMMIT, ...) gets a "read-only" error. A
#          `filter` of get_result_table() must hold no ';'. "One statement" is decided on the
#          text with strings, quoted names and comments blanked by .rD2E_blank_sql(), which
#          follows DuckDB's lexer (dollar-quoted and E'..' strings, nested comments).
#       2. Every statement of both helpers runs in a transaction that is rolled back
#          afterwards (DuckDB and SQLite DDL/DML are transactional), so a write that slips past
#          layer 1 is undone. A statement that ends the transaction itself (COMMIT) defeats the
#          rollback, so a failed rollback is treated as tampering: the in-memory copy is
#          dropped and the user is told to run load_result() again. This is a detection, not a
#          prevention; prevention is layer 1. The stored file is never involved.
#       3. When the result is loaded, DuckDB is told SET enable_external_access = false:
#          COPY ... TO, EXPORT DATABASE, ATTACH of other files, read_csv/read_parquet of
#          arbitrary paths and INSTALL/LOAD are refused by the engine itself. That covers what
#          a rollback cannot undo (files written). The result is already loaded and attached
#          at that point, so reading it is unaffected, and the setting cannot be switched back.
#     result_connection() is the raw handle. The file-access lock applies to it as well, but a
#     user who writes to the tables through it changes only this session's in-memory copy,
#     which the next load_result() replaces.
#   * Types: the data frames come back as tibbles with plain R columns (integer, double,
#     character, logical, Date, POSIXct). DuckDB BIGINT / HUGEINT / UBIGINT (COUNT(*), SUM())
#     arrive as double, because dbplyr, dplyr and ggplot2 do not handle bit64 integer64
#     columns; .rD2E_as_tibble() converts any integer64 column that a connection still returns.

# DuckDB: refuse file access from now on. Called once a result is fully loaded. Not available
# on every engine (RSQLite), where the statement check and the rollback are the defence.
.rD2E_lock_connection <- function(con, backend = NULL) {
  if (inherits(con, "duckdb_connection")) {
    tryCatch(DBI::dbExecute(con, "SET enable_external_access = false"), error = function(e) NULL)
  }
  invisible(con)
}

# Run one read in a transaction that is rolled back afterwards (layer 2 above). If BEGIN fails
# because the caller already has a transaction open on the connection (result_connection()
# users), nothing is rolled back and the statement runs as it is. (DuckDB marks a transaction
# aborted by that failed BEGIN, so do not keep one open across helper calls.)
#
# The rollback is a backstop behind the statement check, and it can be defeated by a statement
# that ends the transaction itself (COMMIT). That is detectable: afterwards there is no
# transaction left to roll back. Then the write is permanent in this session's in-memory copy,
# so the copy is dropped and the user is told to load the result again (the stored file is
# never touched).
.rD2E_run_read <- function(con, sql) {
  begun <- tryCatch({ DBI::dbBegin(con); TRUE }, error = function(e) FALSE)
  res <- tryCatch(DBI::dbGetQuery(con, sql), error = function(e) e)
  if (begun) {
    rolled_back <- tryCatch({ DBI::dbRollback(con); TRUE }, error = function(e) FALSE)
    if (!rolled_back) {
      .rD2E_drop_result()
      stop("the statement ended the read-only transaction, so the loaded result may have been ",
           "changed. It was unloaded; run load_result() again to get it back.", call. = FALSE)
    }
  }
  if (inherits(res, "error")) stop(res)
  res
}

# Data frame from the database -> tibble with plain R columns (see "Types" above).
.rD2E_as_tibble <- function(df) {
  for (i in seq_along(df)) {
    x <- df[[i]]
    if (inherits(x, "integer64")) {
      x <- as.double(x)
      attributes(x) <- NULL
      df[[i]] <- x
    }
  }
  # Columns of a join may share a name (SELECT a.id, b.id): id, id_1 rather than an error.
  tibble::as_tibble(df, .name_repair = function(nm) {
    make.unique(ifelse(nzchar(nm), nm, "column"), sep = "_")
  })
}

# Width of the text the helpers print themselves: the session width, but at most 120 (webR
# sets a very large `width`, which would make a wide table wrap or run on for pages).
.rD2E_print_width <- function() {
  w <- suppressWarnings(as.numeric(getOption("width", 80L)))
  if (length(w) != 1L || is.na(w)) w <- 80
  as.integer(min(max(w, 40), 120))
}

.rD2E_quote <- function(x) .rD2E_qi(x)

# ---- catalogue validation ---------------------------------------------------------------

# The table must be a single name present in the loaded catalogue; names are exact.
.rD2E_check_table <- function(table) {
  .rD2E_require_loaded()
  if (!is.character(table) || length(table) != 1L || is.na(table) || !nzchar(table)) {
    stop("`table` must be a single table name — see list_result_tables().", call. = FALSE)
  }
  if (!(table %in% .rD2E_results$tables$table)) {
    stop(sprintf("Unknown table \"%s\" — see list_result_tables().", table), call. = FALSE)
  }
  invisible(table)
}

# Columns of a (checked) table: tibble `column`, `type`, in table order.
.rD2E_table_columns <- function(table) {
  con <- .rD2E_results$con
  if (inherits(con, "duckdb_connection")) {
    d <- DBI::dbGetQuery(con, sprintf(paste(
      "SELECT column_name, data_type FROM information_schema.columns",
      "WHERE table_catalog = current_database() AND table_schema = 'main' AND table_name = %s",
      "ORDER BY ordinal_position"), DBI::dbQuoteString(con, table)))
    tibble::tibble(column = as.character(d$column_name), type = as.character(d$data_type))
  } else {
    d <- DBI::dbGetQuery(con, sprintf("PRAGMA table_info(%s)", .rD2E_quote(table)))
    tibble::tibble(column = as.character(d$name), type = toupper(as.character(d$type)))
  }
}

# `columns` must be a non-empty character vector of distinct names of the table. Names are
# matched to the table's real column names ignoring case (real results mix START_YEAR in some
# tables and start_year in others): an exact match wins; otherwise the one column that differs
# only by case; two such columns make the name ambiguous, which is an error. Returns the real
# column names, in the order given.
.rD2E_check_columns <- function(table, columns) {
  .rD2E_check_table(table)
  if (!is.character(columns) || length(columns) == 0L || anyNA(columns) || !all(nzchar(columns))) {
    stop("`columns` must be a character vector of column names, e.g. c(\"cohort_id\", \"database_id\").",
         call. = FALSE)
  }
  dup <- unique(columns[duplicated(columns)])
  if (length(dup)) {
    stop(sprintf("`columns` has duplicate names: %s.", paste0("\"", dup, "\"", collapse = ", ")),
         call. = FALSE)
  }
  known <- .rD2E_table_columns(table)$column
  resolved <- character(length(columns))
  unknown <- character()
  for (i in seq_along(columns)) {
    if (columns[i] %in% known) {
      resolved[i] <- columns[i]
      next
    }
    hit <- known[tolower(known) == tolower(columns[i])]
    if (length(hit) == 1L) {
      resolved[i] <- hit
    } else if (length(hit) > 1L) {
      stop(sprintf(paste0("Column \"%s\" is ambiguous in table \"%s\": it matches %s, which differ ",
                          "only by case. Use the exact name."),
                   columns[i], table, paste0("\"", hit, "\"", collapse = " and ")), call. = FALSE)
    } else {
      unknown <- c(unknown, columns[i])
    }
  }
  if (length(unknown)) {
    shown <- if (length(known) > 40L) {
      paste0(paste(known[1:40], collapse = ", "), ", ... (", length(known) - 40L, " more)")
    } else {
      paste(known, collapse = ", ")
    }
    stop(sprintf("Unknown column%s %s in table \"%s\" — see describe_result_table(\"%s\"). Columns are: %s.",
                 if (length(unknown) > 1L) "s" else "",
                 paste0("\"", unknown, "\"", collapse = ", "), table, table, shown), call. = FALSE)
  }
  dup <- unique(resolved[duplicated(resolved)])
  if (length(dup)) {
    stop(sprintf("`columns` has duplicate names: %s given more than once (names are matched ignoring case).",
                 paste0("\"", dup, "\"", collapse = ", ")), call. = FALSE)
  }
  resolved
}

# ---- describe_result_table() ------------------------------------------------------------

describe_result_table <- function(table, n = 5) {
  .rD2E_check_table(table)
  if (!is.numeric(n) || length(n) != 1L || is.na(n) || !is.finite(n) || n < 0 || n != floor(n)) {
    stop("`n` must be a non-negative whole number.", call. = FALSE)
  }
  cols <- .rD2E_table_columns(table)
  info <- .rD2E_results$tables[.rD2E_results$tables$table == table, ]
  w <- .rD2E_print_width()

  cat(sprintf("%s (%s): %s rows, %d columns\n", table, info$module,
              format(info$rows, big.mark = ",", scientific = FALSE), nrow(cols)))
  cat("\nColumns:\n")
  print(cols, n = Inf, width = w)
  if (n > 0) {
    cat(sprintf("\nFirst %s rows:\n", format(n, scientific = FALSE)))
    print(get_result_table(table, limit = n), n = n, width = w)
  }
  invisible(cols)
}

# ---- get_result_table() -----------------------------------------------------------------

get_result_table <- function(table, columns = NULL, filter = NULL, limit = NULL) {
  .rD2E_check_table(table)
  if (!is.null(columns)) columns <- .rD2E_check_columns(table, columns)
  if (!is.null(filter)) {
    if (!is.character(filter) || length(filter) != 1L || is.na(filter) || !nzchar(trimws(filter))) {
      stop("`filter` must be a single non-empty string, e.g. \"cohort_id = 1 AND database_id = 'x'\".",
           call. = FALSE)
    }
    .rD2E_check_single_condition(filter)
  }
  if (!is.null(limit)) {
    if (!is.numeric(limit) || length(limit) != 1L || is.na(limit) || !is.finite(limit) ||
        limit < 1 || limit != floor(limit)) {
      stop("`limit` must be a positive whole number.", call. = FALSE)
    }
  }

  select <- if (is.null(columns)) "*" else paste(.rD2E_quote(columns), collapse = ", ")
  sql <- paste0("SELECT ", select, " FROM ", .rD2E_quote(table))
  # The condition sits on its own lines so that a trailing -- comment cannot swallow the
  # closing parenthesis or the LIMIT.
  if (!is.null(filter)) sql <- paste0(sql, "\nWHERE (\n", filter, "\n)")
  if (!is.null(limit)) sql <- paste0(sql, sprintf("\nLIMIT %.0f", limit))

  tryCatch(.rD2E_as_tibble(.rD2E_run_read(.rD2E_results$con, sql)), error = function(e) {
    stop(sprintf("get_result_table(\"%s\"): %s", table, conditionMessage(e)), call. = FALSE)
  })
}

# ---- query_result() ---------------------------------------------------------------------

# Statements query_result() accepts as its first keyword (layer 1 of the read-only rules).
.rD2E_read_keywords <- c("SELECT", "WITH", "FROM", "VALUES", "TABLE", "SUMMARIZE", "DESCRIBE",
                         "SHOW", "EXPLAIN")

# `sql` with string literals, quoted identifiers and comments replaced by a space, so that
# keywords and semicolons that occur inside them are not looked at. This is a small lexer that
# follows DuckDB's own rules (checked against the engine), because a string form the check does
# not know can hide a second statement:
#   'text'           '' is a quote; a backslash is an ordinary character
#   E'text' e'text'  (E is not part of a longer name) a backslash escapes the next character
#   "name"           "" is a quote
#   -- comment       to the end of the line
#   /* comment */    comments nest
#   $$text$$ $tag$text$tag$   dollar quoting; $ inside a name (a$b$) opens nothing, and
#                    neither does a parameter such as $1
# Something that is not closed swallows the rest of the text; the database rejects such text
# anyway, so nothing runs.
.rD2E_blank_sql <- function(sql) {
  if (!validUTF8(sql)) stop("the SQL text is not valid UTF-8.", call. = FALSE)
  ch <- strsplit(sql, "", fixed = TRUE)[[1]]
  n <- length(ch)
  if (n == 0L) return("")
  idch <- grepl("[A-Za-z0-9_$]", ch) | !grepl("^[\\x01-\\x7F]$", ch, perl = TRUE)  # name characters
  tagch <- grepl("[A-Za-z0-9_]", ch) | !grepl("^[\\x01-\\x7F]$", ch, perl = TRUE)
  out <- character(n)
  o <- 0L
  prev_id <- FALSE            # was the previous character part of a name?
  i <- 1L
  while (i <= n) {
    c <- ch[i]
    end <- 0L                 # last index of a blanked token starting here (0: not a token)
    if (c == "'") {
      esc <- i >= 2L && ch[i - 1L] %in% c("E", "e") && (i == 2L || !idch[i - 2L])
      j <- i + 1L
      end <- n
      while (j <= n) {
        if (esc && ch[j] == "\\") {
          j <- j + 2L
        } else if (ch[j] == "'") {
          if (j < n && ch[j + 1L] == "'") j <- j + 2L else { end <- j; break }
        } else {
          j <- j + 1L
        }
      }
    } else if (c == "\"") {
      j <- i + 1L
      end <- n
      while (j <= n) {
        if (ch[j] == "\"") {
          if (j < n && ch[j + 1L] == "\"") j <- j + 2L else { end <- j; break }
        } else {
          j <- j + 1L
        }
      }
    } else if (c == "-" && i < n && ch[i + 1L] == "-") {
      j <- i + 2L
      while (j <= n && ch[j] != "\n") j <- j + 1L
      end <- j - 1L
    } else if (c == "/" && i < n && ch[i + 1L] == "*") {
      depth <- 1L
      j <- i + 2L
      end <- n
      while (j <= n) {
        if (ch[j] == "/" && j < n && ch[j + 1L] == "*") {
          depth <- depth + 1L; j <- j + 2L
        } else if (ch[j] == "*" && j < n && ch[j + 1L] == "/") {
          depth <- depth - 1L; j <- j + 2L
          if (depth == 0L) { end <- j - 1L; break }
        } else {
          j <- j + 1L
        }
      }
    } else if (c == "$" && !prev_id) {
      j <- i + 1L
      if (j <= n && grepl("[0-9]", ch[j])) {
        j <- 0L                                    # $1: a parameter
      } else {
        while (j <= n && tagch[j]) j <- j + 1L
      }
      if (j > 0L && j <= n && ch[j] == "$") {
        delim <- paste(ch[i:j], collapse = "")
        rest <- if (j < n) substring(sql, j + 1L) else ""
        k <- regexpr(delim, rest, fixed = TRUE)
        end <- if (k > 0L) j + k + nchar(delim) - 1L else n
      }
    }
    if (end > 0L) {
      o <- o + 1L; out[o] <- " "
      i <- end + 1L
      prev_id <- FALSE
    } else {
      o <- o + 1L; out[o] <- c
      prev_id <- idch[i]
      i <- i + 1L
    }
  }
  paste(out[seq_len(o)], collapse = "")
}

# Error unless `text` (the `filter`) holds no second statement: after strings and comments
# are blanked there is no ';' left. The condition is spliced into one SELECT, so without a ';'
# nothing but that SELECT can run.
.rD2E_check_single_condition <- function(text) {
  if (grepl(";", .rD2E_blank_sql(text), fixed = TRUE)) {
    stop("`filter` must be a single condition: a ';' outside strings and comments would start ",
         "another statement.", call. = FALSE)
  }
  invisible(TRUE)
}

# First keyword of a blanked statement ("" if it does not start with a letter).
.rD2E_first_keyword <- function(body) {
  body <- sub("^[(\\s]+", "", body, perl = TRUE)
  m <- regexpr("^[A-Za-z]+", body)
  if (m < 0L) "" else toupper(regmatches(body, m))
}

# Error unless `sql` is one read-only statement; returns nothing.
.rD2E_check_read_only <- function(sql) {
  if (!is.character(sql) || length(sql) != 1L || is.na(sql)) {
    stop("`sql` must be a single non-empty SQL string.", call. = FALSE)
  }
  body <- gsub("^[;[:space:]]+|[;[:space:]]+$", "", .rD2E_blank_sql(sql), perl = TRUE)
  if (!nzchar(body)) stop("`sql` must be a single non-empty SQL string.", call. = FALSE)
  if (grepl(";", body, fixed = TRUE)) {
    stop("query_result: only one statement can be run per call.", call. = FALSE)
  }
  rest <- body
  kw <- .rD2E_first_keyword(rest)
  while (kw == "EXPLAIN") {   # EXPLAIN [ANALYZE] <statement>: judge the statement itself
    rest <- sub("^[(\\s]*EXPLAIN\\s+(ANALYZE\\s+)?", "", rest, perl = TRUE, ignore.case = TRUE)
    kw <- .rD2E_first_keyword(rest)
  }
  if (!(kw %in% .rD2E_read_keywords) ||
      (kw == "WITH" && grepl("\\b(INSERT|UPDATE|DELETE|MERGE)\\b", rest, perl = TRUE, ignore.case = TRUE))) {
    stop(sprintf(paste0("query_result: only read-only queries are allowed (%s); the loaded result ",
                        "is never changed. This statement starts with %s."),
                 paste(.rD2E_read_keywords, collapse = ", "),
                 if (nzchar(kw)) kw else "something that is not a query"), call. = FALSE)
  }
  invisible(TRUE)
}

query_result <- function(sql) {
  .rD2E_require_loaded()
  .rD2E_check_read_only(sql)
  tryCatch(.rD2E_as_tibble(.rD2E_run_read(.rD2E_results$con, sql)), error = function(e) {
    stop(sprintf("query_result: %s", conditionMessage(e)), call. = FALSE)
  })
}

# ---- result_connection() ----------------------------------------------------------------

# The DBI connection of the loaded result, for DBI / dbplyr users. Valid until the next
# load_result() (which closes it) or the end of the kernel session.
result_connection <- function() {
  .rD2E_require_loaded()
  .rD2E_results$con
}
