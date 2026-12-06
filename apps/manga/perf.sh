#!/bin/sh
set -eu

if [ -z "${PLAYWRIGHT_BROWSERS_PATH:-}" ] && [ -d ../../data/pw ]; then
    PLAYWRIGHT_BROWSERS_PATH="$(cd ../.. && pwd)/data/pw"
    export PLAYWRIGHT_BROWSERS_PATH
fi

exec bun test tests/perf.test.ts
