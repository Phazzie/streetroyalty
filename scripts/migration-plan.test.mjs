import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { isMigrationFile, migrationName, pendingMigrations } from "./migration-plan.mjs";
import { projectRoot } from "./with-app-env.mjs";

const AUTH_MIGRATION = "0001_auth.sql";

/**
 * The auth-on copy of the Better Auth schema and its source, or null when the
 * app has not turned sign-in on (the shipped state).
 */
function authSchemaCopy(root) {
  const copy = join(root, "migrations", AUTH_MIGRATION);
  const source = join(root, "migrations/auth", AUTH_MIGRATION);
  if (!existsSync(copy) || !existsSync(source)) return null;
  return { copy: readFileSync(copy, "utf8"), source: readFileSync(source, "utf8") };
}

test("_migrations keys on basename, not path", () => {
  assert.equal(migrationName("/migrations/0002_todos.sql"), "0002_todos.sql");
  assert.equal(migrationName("migrations/auth/0001_auth.sql"), "0001_auth.sql");
  assert.equal(migrationName("0001_auth.sql"), "0001_auth.sql");
});

test("a file already applied from another directory does not re-apply", () => {
  // The auth-on path copies migrations/auth/0001_auth.sql into the globbed
  // directory; a database that already has it must not run it twice.
  assert.deepEqual(pendingMigrations(["/migrations/0001_auth.sql"], ["0001_auth.sql"]), []);
});

test("pending migrations are returned in name order", () => {
  assert.deepEqual(
    pendingMigrations(
      ["/migrations/0003_c.sql", "/migrations/0001_a.sql", "/migrations/0002_b.sql"],
      ["0001_a.sql"],
    ),
    [
      { name: "0002_b.sql", path: "/migrations/0002_b.sql" },
      { name: "0003_c.sql", path: "/migrations/0003_c.sql" },
    ],
  );
});

test("non-.sql entries are dropped (readdir also yields the auth/ directory)", () => {
  assert.equal(isMigrationFile("auth"), false);
  assert.deepEqual(pendingMigrations(["auth", "README.md"], []), []);
});

test("app migrations are applied from the top-level directory and the auth source stays put", () => {
  const migrationsDir = join(projectRoot(), "migrations");
  assert.deepEqual(pendingMigrations(readdirSync(migrationsDir), []), [
    { name: "0001_auth.sql", path: "0001_auth.sql" },
    { name: "0002_studio.sql", path: "0002_studio.sql" },
    { name: "0003_order_flags.sql", path: "0003_order_flags.sql" },
    { name: "0004_ai_usage.sql", path: "0004_ai_usage.sql" },
    { name: "0005_garments.sql", path: "0005_garments.sql" },
    { name: "0010_social.sql", path: "0010_social.sql" },
    { name: "0011_tag_scans.sql", path: "0011_tag_scans.sql" },
    { name: "0012_reports.sql", path: "0012_reports.sql" },
    { name: "0013_cart_colorway_lines.sql", path: "0013_cart_colorway_lines.sql" },
    { name: "0014_action_quotas.sql", path: "0014_action_quotas.sql" },
    { name: "0015_checkout_and_runway.sql", path: "0015_checkout_and_runway.sql" },
    { name: "0016_garment_identity.sql", path: "0016_garment_identity.sql" },
    { name: "0017_design_spots.sql", path: "0017_design_spots.sql" },
    { name: "0018_aop_off_sale.sql", path: "0018_aop_off_sale.sql" },
    { name: "0019_label_stock.sql", path: "0019_label_stock.sql" },
    { name: "0020_order_emails.sql", path: "0020_order_emails.sql" },
    { name: "0021_ai_spend.sql", path: "0021_ai_spend.sql" },
    { name: "0022_pod_catalog.sql", path: "0022_pod_catalog.sql" },
    { name: "0023_clean_results.sql", path: "0023_clean_results.sql" },
    { name: "0024_listing.sql", path: "0024_listing.sql" },
    { name: "0025_stores.sql", path: "0025_stores.sql" },
    { name: "0026_shop_order_alerts.sql", path: "0026_shop_order_alerts.sql" },
    { name: "0027_order_tax.sql", path: "0027_order_tax.sql" },
    { name: "0028_ai_budgets.sql", path: "0028_ai_budgets.sql" },
    { name: "0029_app_secrets.sql", path: "0029_app_secrets.sql" },
    { name: "0030_delete_dec4_test_data.sql", path: "0030_delete_dec4_test_data.sql" },
    { name: "0031_store_kit.sql", path: "0031_store_kit.sql" },
    { name: "0032_stitch_fees.sql", path: "0032_stitch_fees.sql" },
    { name: "0033_print_file_storage.sql", path: "0033_print_file_storage.sql" },
    { name: "0034_refunds_and_expiry.sql", path: "0034_refunds_and_expiry.sql" },
    { name: "0035_printer_holds.sql", path: "0035_printer_holds.sql" },
    { name: "0036_handle_holds.sql", path: "0036_handle_holds.sql" },
    { name: "0037_order_disputes.sql", path: "0037_order_disputes.sql" },
    { name: "0038_retail_recompute.sql", path: "0038_retail_recompute.sql" },
  ]);
  assert.ok(readdirSync(join(migrationsDir, "auth")).includes("0001_auth.sql"));
});

test("this workspace's auth schema copy is byte-identical to its source", () => {
  // An edited copy diverges silently: basename keying skips it on a database
  // that already ran the original, and applies it on a fresh PGLite preview.
  const pair = authSchemaCopy(projectRoot());
  if (pair === null) return; // sign-in off — nothing has been copied up
  assert.equal(
    pair.copy,
    pair.source,
    "migrations/0001_auth.sql has been edited — it must stay a verbatim copy of migrations/auth/0001_auth.sql",
  );
});

test("the copy check reads both files and catches an edit", () => {
  const root = mkdtempSync(join(tmpdir(), "auth-schema-"));
  mkdirSync(join(root, "migrations/auth"), { recursive: true });
  writeFileSync(join(root, "migrations/auth", AUTH_MIGRATION), "create table t ();\n");
  assert.equal(authSchemaCopy(root), null);

  writeFileSync(join(root, "migrations", AUTH_MIGRATION), "create table t ();\n");
  const same = authSchemaCopy(root);
  assert.equal(same.copy, same.source);

  writeFileSync(join(root, "migrations", AUTH_MIGRATION), "create table t (x int);\n");
  const drifted = authSchemaCopy(root);
  assert.notEqual(drifted.copy, drifted.source);
});
