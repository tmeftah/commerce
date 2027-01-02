#!/bin/sh
# Tries a production image on an empty database: start, page, backup, restore, stop, start again.
# Usage: sh docker/smoke.sh <image> [port]. Its container and its folder are its own, and are removed at the end.
set -eu
image=$1
port=${2:-18080}
name=commerce-smoke-$$
dir=$(mktemp -d)
mkdir "$dir/data" "$dir/backups"
run() { docker run --rm -e ADMIN_PASSWORD=smoke-test-only -v "$dir/data:/data" -v "$dir/backups:/backups" "$@"; }
finish() {
  code=$?
  [ $code = 0 ] || docker logs "$name" 2>&1 | tail -30 || true
  docker rm -f "$name" >/dev/null 2>&1 || true
  # the files belong to the user of the container
  docker run --rm --entrypoint rm -v "$dir:/smoke" "$image" -rf /smoke/data /smoke/backups || true
  rmdir "$dir" || true
  exit $code
}
trap finish EXIT
start() {
  run -d --name "$name" -p "127.0.0.1:$port:3000" --memory 512m "$image" >/dev/null
  for _ in $(seq 60); do
    if curl -sf "http://127.0.0.1:$port/api/health"; then echo; return; fi
    sleep 1
  done
  echo "The app did not start."
  return 1
}

start
curl -sf "http://127.0.0.1:$port/" | grep -q '<div id="root">'
[ "$(docker exec "$name" sh -c 'stat -c %U /proc/1')" = node ] || { echo "The app runs as root."; exit 1; }
docker exec -u node "$name" node backup.js
file=$(ls "$dir/backups" | grep '^commerce-.*\.db$' | tail -1)
# the restore refuses a database in use, then works once the app is stopped
if docker exec -u node "$name" node restore.js "/backups/$file" 2>/dev/null; then echo "Restored under a running app."; exit 1; fi
docker stop "$name" >/dev/null
run "$image" node restore.js "/backups/$file"
start
echo "The image works."
