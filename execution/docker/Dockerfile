# syntax=docker/dockerfile:1
# Preserve the absolute prefix embedded in conda/R wrappers. The runtime
# target is also usable as a build context for a process worker.
FROM ghcr.io/prefix-dev/pixi:0.72.2 AS runtime
WORKDIR /var/lib/d2e-flows/hades-flow/baked
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git curl \
    && rm -rf /var/lib/apt/lists/*
COPY execution/hades/pyproject.toml execution/hades/pixi.lock ./
RUN --mount=type=cache,target=/opt/pixi/cache,sharing=locked \
    PIXI_CACHE_DIR=/opt/pixi/cache pixi install --frozen
COPY execution/hades/renv.lock execution/hades/renv.aarch64.lock execution/hades/setup_r.sh execution/hades/rprofile_java.R ./
RUN --mount=type=secret,id=github_pat \
    GITHUB_PAT="$(cat /run/secrets/github_pat 2>/dev/null || true)" \
    MAKEFLAGS="-j$(nproc)" pixi run --frozen setup-r

# Keep the toolchain and caches out of the final runtime.
RUN --network=none set -eu; envdir=.pixi/envs/default; \
    rm -rf "$envdir"/libexec/gcc "$envdir"/lib/gcc "$envdir"/*-conda-linux-gnu \
    && find "$envdir" -type f -name '*.a' -delete \
    && find "$envdir" -name __pycache__ -type d -prune -exec rm -rf {} +

FROM debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979

# R and Python wrappers contain absolute paths for this conda environment.
ENV LANG=C.UTF-8 LC_ALL=C.UTF-8
ENV CONDA_PREFIX=/var/lib/d2e-flows/hades-flow/baked/.pixi/envs/default
COPY --from=runtime --chmod=755 ${CONDA_PREFIX}/ ${CONDA_PREFIX}/
ENV PATH="${CONDA_PREFIX}/bin:${PATH}" \
    JAVA_HOME="${CONDA_PREFIX}/lib/jvm" \
    R_HOME="${CONDA_PREFIX}/lib/R" \
    RHOME="${CONDA_PREFIX}/lib/R" \
    LD_LIBRARY_PATH="${CONDA_PREFIX}/lib/jvm/lib/server:${CONDA_PREFIX}/lib/R/lib:${CONDA_PREFIX}/lib" \
    R_LIBS_USER=/opt/sibyl/R HOME=/tmp

COPY execution/SibylRunner /opt/src/SibylRunner
COPY --chmod=755 execution/cli/sibyl-runner /usr/local/bin/
RUN --network=none mkdir -p "$R_LIBS_USER" /output && chown 10001:10001 /output && \
    echo 'sibyl:x:10001:10001:Sibyl:/tmp:/bin/false' >> /etc/passwd && \
    echo 'sibyl:x:10001:' >> /etc/group && \
    R CMD INSTALL -l "$R_LIBS_USER" /opt/src/SibylRunner
USER 10001:10001
WORKDIR /output
RUN --network=none sibyl-runner --help && Rscript --vanilla -e 'library(SibylRunner); library(Strategus)'
STOPSIGNAL SIGINT
ENTRYPOINT ["/usr/local/bin/sibyl-runner"]
CMD ["--help"]
