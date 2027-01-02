#!/bin/sh
# Fix ownership of mounted volumes, then drop root privileges.
set -e
if [ "$(id -u)" = "0" ]; then
  chown -R node:node /data /backups 2>/dev/null || true
  # the second folder may hold other files of the customer: only ours change owner
  chown node:node /backups-copy /backups-copy/commerce-*.db* 2>/dev/null || true
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
