#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Restores a dump into an EMPTY database named by PGDATABASE. It refuses to
# touch one that already has tables. Run it as the role that owns the schema.
set -eu
dump=${1:?usage: restore.sh FILE}
tables=$(psql -XAtc "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")
if [ "$tables" != 0 ]; then
  echo "database ${PGDATABASE:-} already has $tables tables; restore into an empty one" >&2
  exit 1
fi
pg_restore --exit-on-error --single-transaction --no-owner --dbname "${PGDATABASE:?}" "$dump"
echo "restored into $PGDATABASE"
