#!/bin/sh
# ViauCloudy - healthcheck of the database container (docker-compose.yml runs it in the db container every 10 s).
#
# Healthy means: PostgreSQL accepts TCP connections (only true once the first-start initialisation has finished)
# AND ViauCloudy's own database user is set up. The media server waits for this before it starts.
#
#   viaucloudy_app   the media server connects as this user (DATABASE_URL, password POSTGRES_PASSWORD), and
#                    scripts/restore.sh restores backups as this user. It owns the ViauCloudy database and
#                    everything in it, but it is NOT a superuser: it cannot run programs (COPY ... PROGRAM), read
#                    or write files of the database container, or load extensions that are not marked safe.
#                    So neither SQL smuggled into a backup nor a flaw in the media server reaches beyond the
#                    ViauCloudy database.
#   viaucloudy       (POSTGRES_USER) the superuser the PostgreSQL image created on the first start. Its password
#                    is removed, so it only works from inside this container (docker exec, the helper scripts).
#
# The first run after an update moves an existing install over, once and in a single transaction: it creates
# viaucloudy_app with POSTGRES_PASSWORD, hands it the database and the schemas, tables, views, sequences, types
# and functions the superuser owned, then removes the superuser's password. It logs one line in
# `docker compose logs db`. Every later run only checks (a few catalog lookups).
#
# Runs as root inside the official postgres image (psql over the local socket, which trusts local users).
set -u

SUPERUSER=${POSTGRES_USER:-postgres}
DB=${POSTGRES_DB:-$SUPERUSER}
APP_USER=viaucloudy_app

# Every session of this script looks up names in pg_catalog only, so nothing the database's users created in
# their own schemas (functions, operators) can run with superuser rights here.
export PGOPTIONS='-c search_path=pg_catalog -c lock_timeout=3s -c statement_timeout=20s'
sql() { psql -X -q -A -t -v ON_ERROR_STOP=1 -v VERBOSITY=terse -U "$SUPERUSER" -d "$DB" -v app="$APP_USER"; }

pg_isready -q -h 127.0.0.1 -U "$SUPERUSER" -d "$DB" || exit 1

# Objects in the ViauCloudy schemas that the superuser still owns. Indexes, TOAST tables, the row types of tables
# and the sequences of serial / identity columns change owner together with their table; members of an extension
# (pg_trgm) stay with the extension.
todo_relations="
  SELECT c.oid, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE c.relowner = (SELECT oid FROM pg_roles WHERE rolname = current_user)
     AND n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
     AND (c.relkind IN ('r', 'p', 'v', 'm', 'f')
          OR (c.relkind = 'S' AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_class'::regclass
                AND d.objid = c.oid AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('a', 'i'))))
     AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid
                       AND d.deptype = 'e')"

state=$(
  sql <<SQL
SELECT CASE WHEN count(*) = 1 THEN 'ok' ELSE 'setup' END
  FROM pg_authid a JOIN pg_database d ON d.datdba = a.oid AND d.datname = current_database()
 WHERE a.rolname = :'app' AND a.rolcanlogin AND a.rolpassword IS NOT NULL
   AND NOT (a.rolsuper OR a.rolcreaterole OR a.rolcreatedb OR a.rolreplication OR a.rolbypassrls)
   AND (SELECT rolpassword IS NULL FROM pg_authid WHERE rolname = current_user)
   AND NOT EXISTS ($todo_relations);
SQL
) || exit 1
[ "$state" = ok ] && exit 0

if [ -z "${POSTGRES_PASSWORD:-}" ]; then
  echo "POSTGRES_PASSWORD is not set in the database container"
  exit 1
fi

# The password reaches the server only inside this session (never on a command line). Errors are logged without
# the statement, so it cannot end up in the log either.
sql >/dev/null <<SQL || exit 1
\getenv app_password POSTGRES_PASSWORD
SET log_error_verbosity = terse;
SET log_min_error_statement = panic;
SET viaucloudy.app_user = :'app';
SET viaucloudy.app_password = :'app_password';
DO \$setup\$
DECLARE
  app text := current_setting('viaucloudy.app_user');
  pw text := current_setting('viaucloudy.app_password');
  su oid := (SELECT oid FROM pg_roles WHERE rolname = current_user);
  created boolean := false;
  moved integer := 0;
  r record;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = app) THEN
    EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L', app, pw);
    created := true;
  ELSIF (SELECT rolpassword IS NULL FROM pg_authid WHERE rolname = app) THEN
    EXECUTE format('ALTER ROLE %I PASSWORD %L', app, pw);
  END IF;
  EXECUTE format('ALTER ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS', app);
  IF (SELECT datdba FROM pg_database WHERE datname = current_database()) <> (SELECT oid FROM pg_roles WHERE rolname = app) THEN
    EXECUTE format('ALTER DATABASE %I OWNER TO %I', current_database(), app);
  END IF;

  FOR r IN
    SELECT 1 AS step, format('ALTER SCHEMA %I OWNER TO %I', n.nspname, app) AS stmt
      FROM pg_namespace n
     WHERE n.nspowner = su AND n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
       AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_namespace'::regclass AND d.objid = n.oid AND d.deptype = 'e')
    UNION ALL
    SELECT 2, format('ALTER %s %s OWNER TO %I',
                     CASE t.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'f' THEN 'FOREIGN TABLE'
                                    WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, t.oid::regclass, app)
      FROM ($todo_relations) t
    UNION ALL
    SELECT 3, format('ALTER %s %s OWNER TO %I', CASE ty.typtype WHEN 'd' THEN 'DOMAIN' ELSE 'TYPE' END, ty.oid::regtype, app)
      FROM pg_type ty JOIN pg_namespace n ON n.oid = ty.typnamespace
     WHERE ty.typowner = su AND n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
       AND (ty.typtype IN ('e', 'd', 'r') OR (ty.typtype = 'c' AND (SELECT relkind FROM pg_class WHERE oid = ty.typrelid) = 'c'))
       AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_type'::regclass AND d.objid = ty.oid AND d.deptype = 'e')
    UNION ALL
    SELECT 4, format('ALTER ROUTINE %s OWNER TO %I', p.oid::regprocedure, app)
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE p.proowner = su AND n.nspname <> 'information_schema' AND n.nspname !~ '^pg_'
       AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
    ORDER BY 1
  LOOP
    EXECUTE r.stmt;
    moved := moved + 1;
  END LOOP;

  IF (SELECT rolpassword IS NOT NULL FROM pg_authid WHERE oid = su) THEN
    EXECUTE format('ALTER ROLE %I PASSWORD NULL', current_user);
  END IF;
  RAISE LOG 'ViauCloudy: the media server now uses the database user % (%; % objects handed over to it). The superuser % has no password any more: use it with docker exec only.',
    app, CASE WHEN created THEN 'created' ELSE 'checked' END, moved, current_user;
END
\$setup\$;
SQL
exit 0
