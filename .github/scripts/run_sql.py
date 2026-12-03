"""Runs one SQL file against the live Supabase project for the "Database" workflow, and prints the results.

  status     read-only: which migrations are recorded, and which tables exist. Changes nothing.
  check      a file from supabase/tests/. Always inside one transaction that is thrown away at the end, so nothing is saved.
             Its results are printed one per line.
  migration  a file from supabase/migrations/, inside one transaction: all of it is applied or none of it is.
             It is then recorded in Supabase's migration list, unless one with the same name is there already.
"""
import json, os, pathlib, re, sys, urllib.error, urllib.request

PROJECT = os.environ["PROJECT"]
TOKEN = os.environ.get("SUPABASE_ACCESS_TOKEN", "")
ACTION = os.environ["ACTION"]
FILE = os.environ.get("FILE", "").strip()
CONFIRM = os.environ.get("CONFIRM", "").strip().strip('"').lower()

RAISE = "do $x$ begin raise exception 'RESULTS: %', (select string_agg(k||' = '||coalesce(v,''), ' | ' order by i) from t_out); end $x$;"
STATUS = """
select 'migration' as kind, name as item, version as detail from supabase_migrations.schema_migrations
union all
select 'table', tablename, case when rowsecurity then 'locked to its firm' else 'NOT LOCKED' end from pg_tables where schemaname = 'public'
order by 1, 2;
"""


def run(sql: str, read_only: bool = False):
    req = urllib.request.Request(
        f"https://api.supabase.com/v1/projects/{PROJECT}/database/query",
        data=json.dumps({"query": sql, "read_only": read_only}).encode(),
        headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json", "User-Agent": "cabdesk-database-workflow"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return True, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        body = e.read().decode(errors="replace")
        try:
            body = json.loads(body)
        except ValueError:
            pass
        return False, {"status": e.code, "body": body}


def fail(msg: str):
    print(f"::error::{msg}")
    sys.exit(1)


def message_of(res) -> str:
    b = res.get("body") if isinstance(res, dict) else res
    if isinstance(b, dict):
        return str(b.get("message") or b.get("error") or b)
    return str(b)


def print_rows(rows):
    if not rows:
        print("(no rows)")
        return
    for r in rows:
        print(" | ".join(f"{k}: {v}" for k, v in r.items()))


if not TOKEN:
    fail("The SUPABASE_ACCESS_TOKEN secret is missing.")

if ACTION == "status":
    ok, res = run(STATUS, read_only=True)
    if not ok:
        fail(f"Could not read the database ({res.get('status')}): {message_of(res)}")
    print_rows(res)
    sys.exit(0)

folder = {"check": "supabase/tests/", "migration": "supabase/migrations/"}[ACTION]
path = pathlib.Path(FILE)
if not FILE.startswith(folder) or not FILE.endswith(".sql") or ".." in path.parts or not path.is_file():
    fail(f"For '{ACTION}' the file must be an existing .sql file in {folder} (got '{FILE}').")
sql = path.read_text()
# the workflow decides where the transaction starts and ends, never the file
body = re.sub(r"(?im)^\s*(begin|commit|rollback)\s*;\s*$", "", sql)
if re.search(r"(?i)\bcommit\s*;", body.replace("on commit drop", "")):
    fail("The file ends its own transaction part-way; refusing to run it.")

if ACTION == "check":
    if "RESULTS:" not in body:
        # older checks end with "select k, v from t_out order by i": turn that into the results message instead
        body = re.sub(r"(?is)select\s+k\s*,\s*v\s+from\s+t_out\s+order\s+by\s+i\s*;\s*$", "", body.rstrip()) + "\n" + RAISE
    ok, res = run("begin;\n" + body + "\n")   # the RESULTS error always undoes everything
    text = message_of(res) if not ok else json.dumps(res)
    m = re.search(r"RESULTS:\s*(.*)", text, re.S)
    if not m:
        fail(f"The check did not finish ({res.get('status') if isinstance(res, dict) else ''}): {text}")
    items = [x.strip() for x in m.group(1).split(" | ")]
    # each check names what it expects (ok, 0, blocked, or a count in brackets); these words always mean a problem
    alarm = re.compile(r"LEAK|ALLOWED|CHANGED|DELETED|wrong|fail", re.I)
    bad = [it for it in items if alarm.search(it.rpartition(" = ")[2])]
    for it in items:
        print(("  !!   " if it in bad else "       ") + it.strip('"}'))
    print(f"\n{len(items)} results; {len(bad)} flagged. Nothing was saved.")
    if bad:
        fail(f"{len(bad)} item(s) flagged: " + "; ".join(bad))
    sys.exit(0)

if ACTION == "migration":
    if CONFIRM != "apply migration":
        fail('Type "apply migration" in the confirm box to apply a migration.')
    name = path.stem.replace("'", "")
    record = (f"insert into supabase_migrations.schema_migrations (version, name) "
              f"select to_char(now() at time zone 'utc', 'YYYYMMDDHH24MISS'), '{name}' "
              f"where not exists (select 1 from supabase_migrations.schema_migrations where name = '{name}');")
    ok, res = run("begin;\n" + body + "\n" + record + "\ncommit;\n")
    if not ok:
        fail(f"Not applied; nothing changed ({res.get('status')}): {message_of(res)}")
    print(f"Applied {path.name} and recorded it as '{name}'.")
    sys.exit(0)

fail(f"Unknown action '{ACTION}'.")
