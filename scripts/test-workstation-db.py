#!/usr/bin/env python3
"""Check that workstation API grants are explicit and deletion is allowlisted."""

import re
from pathlib import Path


SCRIPT = Path("scripts/workstation-db").read_text()
MIGRATIONS = Path("db-migrations/src/main/resources/db/migration")


def migration_tables():
    tables = set()
    for path in MIGRATIONS.glob("*.sql"):
        text = path.read_text()
        tables.update(re.findall(r"(?im)^\s*create\s+table(?:\s+if\s+not\s+exists)?\s+([a-z_][a-z0-9_]*)", text))
    return tables - {"media_upload_buckets", "push_subscription_versions", "template_questions",
                     "template_saves", "template_ratings", "template_favourites"}


def grant_tables(marker):
    section = SCRIPT.split(marker, 1)[1].split("TO howuliking_api", 1)[0]
    return set(re.findall(r"howuliking\.([a-z_][a-z0-9_]*)", section))


def main():
    assert "FROM pg_tables" not in SCRIPT
    assert "FROM pg_views" not in SCRIPT
    assert "REVOKE ALL ON ALL TABLES IN SCHEMA howuliking FROM howuliking_api" in SCRIPT
    write_tables = grant_tables("GRANT SELECT, INSERT, UPDATE ON TABLE")
    delete_tables = grant_tables("GRANT DELETE ON TABLE")
    tables = migration_tables()
    append = grant_tables("GRANT SELECT, INSERT ON TABLE")
    update = grant_tables("GRANT SELECT, UPDATE ON TABLE")
    read = grant_tables("GRANT SELECT ON TABLE")
    assert append == {"gdpr_case_amendments", "notification_intents", "template_copy_replays"}
    assert update == {"approved_photo_sweep", "data_export_build_slot", "template_ranking_refresh"}
    assert "template_interactions" in write_tables and "template_questions" in read
    assert read & tables == {"moderation_text_rule_starters", "push_deliveries", "template_tags"}
    assert not write_tables & (append | update | read)
    expected = tables - {"push_firebase_cooldowns"}
    granted = write_tables | append | update | (read & tables)
    assert granted == expected, (sorted(expected - granted), sorted(granted - expected))
    assert not (write_tables | read) & {"flyway_schema_history", "mobile_diagnostics_operator", "product_export"}
    statements = [path.read_text() for module in ("backend", "privacy-jobs")
                  for path in Path(module, "src/main/java").rglob("*.java")]
    for migration in MIGRATIONS.glob("*.sql"):
        statements.extend(re.findall(r"\$\$(.*?)\$\$", migration.read_text(), re.S))
    required = set(re.findall(r"(?i)\bdelete\s+from\s+([a-z_]+)", "\n".join(statements))) & tables
    # ApiRetention binds each constant table name to the same bounded DELETE statement.
    retention = Path("backend/src/main/java/app/howuliking/ApiRetention.java").read_text()
    drained = set(re.findall(r'\bdrain\("([a-z_]+)"', retention))
    assert drained and drained <= tables, drained - tables
    required.update(drained)
    assert required == delete_tables, (required - delete_tables, delete_tables - required)
    rewrite = Path("db-migrations/src/main/resources/grants/rewrite.sql").read_text()
    rewrite_delete = rewrite.split("GRANT DELETE ON TABLE", 1)[1].split("TO rewrite_api", 1)[0]
    actual_delete = {name.strip() for name in rewrite_delete.split(",")}
    assert actual_delete == required, (required - actual_delete, actual_delete - required)
    assert "GRANT USAGE ON ALL SEQUENCES" not in SCRIPT
    assert grant_tables("GRANT USAGE ON SEQUENCE") == {"round_summary_work_id_seq", "gdpr_case_amendments_id_seq"}
    assert r"\if :keep_product_export" in SCRIPT
    assert "GRANT SELECT, MAINTAIN ON howuliking.template_rankings TO howuliking_api" in SCRIPT
    print("Workstation DB grants: explicit migration allowlist, selective DELETE privileges")


if __name__ == "__main__":
    main()
