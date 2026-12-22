#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Proves that a backup can be restored: backs up PGDATABASE, restores it into a
# temporary database and compares the contents of every table.
set -eu
here=$(dirname "$0")
source_db=${PGDATABASE:?}
scratch="restore_test_$$"
directory=$(mktemp -d)
cleanup() {
  PGDATABASE=$source_db psql -Xqc "DROP DATABASE IF EXISTS $scratch"
  rm -r "$directory"
}
trap cleanup EXIT
fingerprint() {
  psql -XAtc "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1" | while read -r table; do
    psql -XAtc "SELECT '$table', count(*), md5(coalesce(string_agg(md5(t::text), '' ORDER BY md5(t::text)), '')) FROM \"$table\" t"
  done
}
dump=$(BACKUP_DIRECTORY=$directory sh "$here/backup.sh")
before=$(fingerprint)
psql -Xqc "CREATE DATABASE $scratch"
PGDATABASE=$scratch sh "$here/restore.sh" "$dump"
after=$(PGDATABASE=$scratch; export PGDATABASE; fingerprint)
if [ "$before" != "$after" ]; then
  echo "restored data differs (was the database being written to?)" >&2
  exit 1
fi
echo "backup restored and verified:"
echo "$after" | cut -d'|' -f1,2
