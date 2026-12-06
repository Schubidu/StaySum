#!/usr/bin/env bash
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
export CLOUDFLARE_DEPENDENCIES_INSTRUMENTATION=false
export CLOUDFLARE_SEND_METRICS=false
node --version
npm --version
# Fail rather than silently install under an incompatible Node version.
npm ci --engine-strict
