#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Writes one compressed dump and removes old ones. Connection settings come
# from the standard PG* variables.
set -eu
directory=${BACKUP_DIRECTORY:-/backups}
keep_days=${BACKUP_KEEP_DAYS:-14}
umask 077
mkdir -p "$directory"
name="$directory/sketch-$(date -u +%Y%m%dT%H%M%SZ).dump"
# Renamed only when complete, so a half-written file is never taken for a backup.
pg_dump --format=custom --no-owner --file "$name.partial"
pg_restore --list "$name.partial" >/dev/null
mv "$name.partial" "$name"
find "$directory" -name 'sketch-*.dump' -mtime "+$keep_days" -delete
echo "$name"
