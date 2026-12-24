#!/bin/sh
# Development: installs the packages only when package-lock.json (or Node) changed since last time.
# `npm ci` empties node_modules first, so running it at every start left nothing when the network failed.
set -e
wanted="$(node -v) $(sha256sum package-lock.json | cut -d' ' -f1)"
stamp=node_modules/.installed
if [ "$(cat "$stamp" 2>/dev/null)" = "$wanted" ]; then exit 0; fi

echo "Installing packages (first start, or dependencies changed)…"
for attempt in 1 2 3 4 5; do
  # what was already downloaded is kept in the npm cache, so each attempt continues the previous one
  if npm ci --prefer-offline --no-audit --no-fund --loglevel=error; then
    echo "$wanted" > "$stamp"
    exit 0
  fi
  echo "Download interrupted (attempt $attempt of 5)."
  sleep 3
done
echo "Packages could not be installed: check the internet connection, then run make dev again."
exit 1
