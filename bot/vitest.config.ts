import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { parse } from "yaml";

const collector = (p: string) => fileURLToPath(new URL(`../collector/applyfinders/${p}`, import.meta.url));

/** Codes from the collector, so a test can check the bot stays in sync with it. */
function collectorCodes() {
  const taxonomy = parse(readFileSync(collector("taxonomy.yaml"), "utf8")) as Record<
    string,
    { fields: Record<string, unknown> }
  >;
  const fields = Object.entries(taxonomy).flatMap(([area, spec]) => [area, ...Object.keys(spec.fields)]);
  const models = readFileSync(collector("models.py"), "utf8");
  const levels = [...(models.match(/LEVELS = \(([^)]*)\)/)?.[1] ?? "").matchAll(/"(\w+)"/g)].map((m) => m[1]);
  return { fields, levels };
}

/** Flag images bundled with the Mini App, so a test can check every country has one. */
const flagFiles = () => readdirSync(fileURLToPath(new URL("./public/app/flags", import.meta.url)));

export default defineConfig(async () => {
  const migrations = await readD1Migrations(fileURLToPath(new URL("./migrations", import.meta.url)));
  const codes = collectorCodes();
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            COLLECTOR_FIELD_CODES: codes.fields,
            COLLECTOR_LEVEL_CODES: codes.levels,
            MINI_APP_FLAGS: flagFiles(),
            TELEGRAM_BOT_TOKEN: "123:test-token",
            TELEGRAM_WEBHOOK_SECRET: "test-secret-0123456789",
            ADMIN_CHAT_IDS: "900",
            ADMIN_SECRET: "admin-secret-for-tests-only-123",
            INGEST_SECRET: "ingest-secret-for-tests-only-456",
            // Nothing listens here: any real Telegram call in a test fails fast.
            TELEGRAM_API_ROOT: "http://127.0.0.1:9",
            BOT_INFO: JSON.stringify({
              id: 123,
              is_bot: true,
              first_name: "ApplyFinders",
              username: "applyfinders_test_bot",
              can_join_groups: false,
              can_read_all_group_messages: false,
              supports_inline_queries: false,
              can_connect_to_business: false,
              has_main_web_app: false,
            }),
          },
        },
      }),
    ],
    test: {
      setupFiles: ["./test/setup.ts"],
    },
  };
});
