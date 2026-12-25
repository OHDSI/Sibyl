# Build from the repository root. Reuse only the locked scientific prefix.
FROM ghcr.io/ohdsi/d2e-dataflow-gen-worker-studies@sha256:b27864beccd1a8d6a07cecbd50492b43a1fc63ad009d159945bb0daa1ee82872 AS runtime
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
RUN mkdir -p "$R_LIBS_USER" /output && chown 10001:10001 /output && \
    echo 'sibyl:x:10001:10001:Sibyl:/tmp:/bin/false' >> /etc/passwd && \
    echo 'sibyl:x:10001:' >> /etc/group && \
    R CMD INSTALL -l "$R_LIBS_USER" /opt/src/SibylRunner
USER 10001:10001
WORKDIR /output
RUN sibyl-runner --help && Rscript --vanilla -e 'library(SibylRunner); library(Strategus)'
STOPSIGNAL SIGINT
ENTRYPOINT ["/usr/local/bin/sibyl-runner"]
CMD ["--help"]
