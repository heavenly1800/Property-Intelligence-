"""Run two real sessions against the disposable, migrated PostgreSQL fixture."""

import os
import subprocess
import time

DATABASE = "pi_wholesale_migration_test"
ORG = "47000000-0000-0000-0000-000000000001"
ACTOR = "46000000-0000-0000-0000-000000000001"


def psql_command():
    container = os.environ.get("POSTGRES_CONTAINER")
    if container:
        command = ["docker", "exec", "-i", container, "psql"]
    else:
        port = str(int(os.environ["PGPORT"]))
        command = ["psql", "--host=127.0.0.1", "--port=" + port]
    return command + ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", DATABASE]


def query(sql):
    result = subprocess.run(psql_command(), input=sql, capture_output=True, text=True, check=True, timeout=20)
    return result.stdout.strip()


def wait_for(sql):
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        if query(sql) == "t":
            return
        time.sleep(.1)
    raise AssertionError("PostgreSQL sessions did not reach the expected synchronization point")


def race(first_sql, second_sql):
    first_prefix = "BEGIN; SET LOCAL statement_timeout='20s'; SET LOCAL application_name='wholesale-first'; SET LOCAL ROLE service_role;"
    second_prefix = first_prefix.replace("wholesale-first", "wholesale-second")
    first = subprocess.Popen(psql_command(), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    second = None
    try:
        first.stdin.write(first_prefix + "\n" + first_sql + "\n")
        first.stdin.flush()
        wait_for("SELECT EXISTS (SELECT FROM pg_stat_activity WHERE application_name='wholesale-first' AND state='idle in transaction');")
        second = subprocess.Popen(
            psql_command() + ["-c", second_prefix + second_sql + "COMMIT;"],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        )
        wait_for("SELECT EXISTS (SELECT FROM pg_stat_activity WHERE application_name='wholesale-second' AND wait_event_type='Lock');")
        stdout_first, error_first = first.communicate("COMMIT;\n", timeout=20)
        stdout_second, error_second = second.communicate(timeout=20)
        if first.returncode or second.returncode:
            raise AssertionError(f"PostgreSQL concurrent writes failed: {error_first} {error_second}")
        return stdout_first.strip(), stdout_second.strip()
    finally:
        for process in (first, second):
            if process is not None and process.poll() is None:
                process.kill()
                process.communicate(timeout=10)


def test_concurrent_writes():
    if query(f"SELECT EXISTS (SELECT FROM public.organizations WHERE organization_id='{ORG}' AND slug='wholesale-fixture-a');") != "t":
        raise RuntimeError("Expected the synthetic wholesale fixture. Refusing to write.")

    def save(scanner_id, source_id, address):
        return f"""SELECT property_id, created FROM public.save_wholesale_opportunity(
            '{ORG}', '{ACTOR}', '{scanner_id}', '{source_id}',
            '{{"address":"{address}","city":"Toledo","state":"OH"}}', '{{}}', '{{}}', '{{}}', '{{}}', '{{}}', 'Concurrent save'
        );"""

    first, second = race(
        save("48000000-0000-0000-0000-000000000100", "race-a", "99 Race Road"),
        save("48000000-0000-0000-0000-000000000101", "race-b", "99 Race Rd"),
    )
    property_id, created = first.split("|")
    if created != "t" or second != property_id + "|f":
        raise AssertionError("Concurrent saves did not converge on one CRM property")
    records = query(f"""
        SELECT (SELECT count(*) FROM public.wholesale_opportunities WHERE property_id = '{property_id}'),
               (SELECT count(*) FROM public.property_notes WHERE property_id = '{property_id}'),
               (SELECT count(*) FROM public.property_activity WHERE property_id = '{property_id}');
    """)
    if records != "1|1|1":
        raise AssertionError("Concurrent import created orphaned or duplicate CRM rows")

    def update(value):
        return f"""SELECT version FROM public.update_wholesale_underwriting(
            '{ORG}', '{ACTOR}', '{property_id}', 1, '{{"revision":"{value}"}}', '{{}}'
        );"""

    if race(update("winner"), update("stale")) != ("2", ""):
        raise AssertionError("Concurrent revisions both succeeded or failed to increment the version")
    if query(f"SELECT current_underwriting->>'revision' FROM public.wholesale_opportunities WHERE property_id='{property_id}';") != "winner":
        raise AssertionError("A stale underwriting revision overwrote the winner")
    print("Concurrent organization-scoped save and underwriting revision checks passed.")


if __name__ == "__main__":
    test_concurrent_writes()
