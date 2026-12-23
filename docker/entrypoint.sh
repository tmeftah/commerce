#!/bin/sh
# Fix ownership of mounted volumes, then drop root privileges.
set -e
if [ "$(id -u)" = "0" ]; then
  chown -R node:node /data /backups /backups-copy 2>/dev/null || true
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
