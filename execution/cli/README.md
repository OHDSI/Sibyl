# Run a reviewed study locally

Prepare the [locked runtime](../environments/README.md) once. Use a trusted workstation and review the study and its source before executing. Checksums detect changes to the supplied bytes. They cannot authenticate the author or establish that a study is safe.

Copy [site.example.json](site.example.json) to a private site.yml outside the repository. This file uses the JSON subset of YAML. Set a dataset alias, PostgreSQL JDBC URL, lower-case CDM schema, work schema prefix, PostgreSQL driver path and SHA-256 digest from a trusted source. Set CDM_USER and CDM_PASSWORD in the local process environment through your secret manager. Keep the values out of the file, command line, ZIP and image. The login needs read access to the CDM and permission to create temporary work schemas in the database. Use a dedicated test database first.

From a shell in the prepared environment run the following commands.

```sh
sibyl-runner validate study.zip
sibyl-runner check-environment study.zip --config site.yml
sibyl-runner run study.zip --config site.yml --output results.zip
sibyl-runner validate-results results.zip --study study.zip
```

Open [run-study.R](run-study.R) in RStudio configured for the same R installation, library and JVM. Set the working directory to the study folder. The template calls the same package functions used by the CLI. To create a Network-compatible database use the following command or set `network = TRUE` in runStudy.

```sh
sibyl-runner run study.zip --network --config site.yml --output network.zip
```

This only prepares a local package. Review the contents, small cells and site disclosure rules before sharing. Network conversion requires CSV tables with matching model specifications and supported column types. Unsupported types, conflicting tables and malformed data fail the run. A conventional run returns module CSVs.

Each execution creates a unique work schema and drops only that schema on normal return or R error. No shared work schema is reused. Use an interrupt for graceful cancellation. After a machine failure, forced termination or loss of database connectivity, reconcile abandoned schemas with the database administrator before removal. Output is published via a hard link and never overwrites an existing file. Use a new output name on a local filesystem supporting hard links. A failed run can be retried with a new run ID.

## Container

Build at the repository root on Linux AMD64 with Docker BuildKit. The builder restores the Sibyl Pixi and R locks over the network. Optionally pass `--secret id=github_pat,env=GITHUB_TOKEN` to raise GitHub download limits. Runner installation and smoke checks run offline. The container invokes R directly. No study files, site settings or credentials are included in the build context.

```sh
docker build -t sibyl-runner:local -f execution/docker/Dockerfile .
```

In a separate directory, put study.zip in study/, and site.yml and postgresql.jar in site/. Use the driver path /site/postgresql.jar and a database hostname reachable from the container. Make output/ writable by UID 10001 and make the inputs readable by that user. Limit network access to the site database. Supply the credential variables from the environment.

```sh
docker run --rm --read-only --tmpfs /tmp:exec \
  --mount "type=bind,src=$PWD/study,dst=/study,readonly" \
  --mount "type=bind,src=$PWD/site,dst=/site,readonly" \
  --mount "type=bind,src=$PWD/output,dst=/output" \
  -e CDM_USER -e CDM_PASSWORD sibyl-runner:local \
  run /study/study.zip --config /site/site.yml --output /output/results.zip
```

The container requires database access during execution. Provisioning can be done beforehand on a connected machine. No R, Java or driver download occurs during a run. See [results packaging](../../packages/results-package/README.md) for validation and format checks.
