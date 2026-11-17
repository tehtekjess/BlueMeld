#!/bin/sh
# BlueMeld: a restorable copy of the database, without credentials, for the customer's handover
# (docs/user-guide.md, section 4). It runs in the database container: the scrub SQL that
# `bluemeld scrub-sql` writes comes in on standard input, the dump (pg_dump's custom format) goes out
# on standard output, and messages go to standard error.
#
#   docker compose cp scripts/handover_dump.sh db:/tmp/handover_dump.sh
#   docker compose exec -T app bluemeld scrub-sql \
#     | docker compose exec -T db sh /tmp/handover_dump.sh > handover.dump
#
# The dump copies the whole server, so it is made only when the server holds one organization. The
# database is copied into a scratch database, the credentials are removed there, the copy is dumped,
# and the scratch database is dropped, also when a step fails. The live database is only read.
set -eu
set -o pipefail

DB="${POSTGRES_DB:-bluemeld}"
ROLE="${POSTGRES_USER:-bluemeld}"
# The scratch copy: `<database>_handover_<pid>`. One left behind (the container killed mid-dump) is
# found with: psql -c "SELECT datname FROM pg_database WHERE datname LIKE '%\_handover\_%'"
SCRATCH="${DB}_handover_$$"

say() {
  echo "handover_dump: $*" >&2
}

scrub=$(cat)
scrub=${scrub#"$(printf '\357\273\277')"}  # Windows PowerShell may start what it pipes with a byte-order mark
case "$scrub" in
  *"DELETE FROM auth_sessions"*) ;;
  *)
    say "standard input is not the scrub SQL; pipe in the output of: bluemeld scrub-sql"
    exit 1
    ;;
esac

orgs=$(psql -X -q -t -A -U "$ROLE" -d "$DB" -c "SELECT count(*) FROM organizations")
if [ "$orgs" != "1" ]; then
  say "the server holds $orgs organizations; the dump copies the whole server, so it is made only when it holds one"
  exit 1
fi

drop_scratch() {
  dropdb -U "$ROLE" --if-exists "$SCRATCH" >/dev/null 2>&1 || say "could not drop the scratch database $SCRATCH; drop it by hand"
}
trap drop_scratch EXIT
# ash runs the EXIT trap only on an exit, so a signal is turned into one: an interrupted dump still
# drops its scratch database. Nothing can trap SIGKILL; the name above finds what it leaves.
trap 'exit 1' INT TERM HUP

createdb -U "$ROLE" "$SCRATCH"
pg_dump -U "$ROLE" "$DB" | psql -X -q -v ON_ERROR_STOP=1 -U "$ROLE" -d "$SCRATCH" >/dev/null
printf '%s\n' "$scrub" | psql -X -q -v ON_ERROR_STOP=1 -U "$ROLE" -d "$SCRATCH" >/dev/null
pg_dump -U "$ROLE" -Fc "$SCRATCH"
say "dumped the database without credentials"
