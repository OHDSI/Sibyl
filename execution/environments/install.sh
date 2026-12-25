#!/usr/bin/env bash
# Network access is required only during provisioning.
set -euo pipefail
cd "$(dirname "$0")"/../hades
sha256sum -c <<'HASHES'
154a9d6ce522e9530da0ba2bcc8c6bdb2fff7844fa52b7112bdb0554a1968f91  renv.aarch64.lock
4fc13fbb1b6fd22d0ec60e14990d5c44b989e0933f77b850ca5eb31dc9abbed1  renv.lock
2fb2a4aaeae3bee3fcb5038704e6366dd8061aff697e834406ad685b23ae2743  pixi.lock
HASHES
cmp strategus_plugin/patch_treatment_patterns.R ../SibylRunner/inst/patch_treatment_patterns.R
pixi install --locked
pixi run --locked setup-r
pixi run --locked env -u JAVA_TOOL_OPTIONS R CMD INSTALL ../SibylRunner
pixi run --locked env -u JAVA_TOOL_OPTIONS Rscript --vanilla -e 'library(SibylRunner); library(Strategus)'
