#!/bin/sh
set -eu

# Prefer a browser cache inside the repo when one was installed for this
# environment; otherwise let Playwright use its normal cache.
if [ -z "${PLAYWRIGHT_BROWSERS_PATH:-}" ] && [ -d ../../data/pw ]; then
    PLAYWRIGHT_BROWSERS_PATH="$(cd ../.. && pwd)/data/pw"
    export PLAYWRIGHT_BROWSERS_PATH
fi

exec bun test tests/page-editor.test.ts tests/cross-tool.test.ts
