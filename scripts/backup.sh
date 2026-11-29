#!/usr/bin/env bash
set -euo pipefail
: "${SUPABASE_DB_URL:?Set the session pooler backup URL}"
: "${BACKUP_AGE_RECIPIENT:?Set the age public encryption key}"
umask 077
task_backup_dir=$(mktemp -d)
trap 'rm -rf -- "$task_backup_dir"' EXIT
supabase db dump --db-url "$SUPABASE_DB_URL" --role-only -f "$task_backup_dir/roles.sql"
supabase db dump --db-url "$SUPABASE_DB_URL" -f "$task_backup_dir/schema.sql"
supabase db dump --db-url "$SUPABASE_DB_URL" --data-only --use-copy -f "$task_backup_dir/data.sql" -x 'storage.buckets_vectors' -x 'storage.vector_indexes'
# Fail rather than silently uploading an incomplete backup if CLI defaults change.
for task_required_table in 'auth.users' 'app.users' 'app.sales'; do
  if ! grep -Fq "COPY $task_required_table " "$task_backup_dir/data.sql"; then
    echo "Backup is missing a required application/Auth table" >&2
    exit 1
  fi
done
mkdir -p backups
tar -C "$task_backup_dir" -czf - roles.sql schema.sql data.sql | age -r "$BACKUP_AGE_RECIPIENT" -o "backups/aero-group-$(date -u +%Y%m%dT%H%M%SZ).tar.gz.age"
