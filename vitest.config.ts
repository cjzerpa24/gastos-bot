import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig, type ViteUserConfig } from "vitest/config";

export default defineConfig(async (): Promise<ViteUserConfig> => {
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        // Tests never call Workers AI (the OCR is faked); no Cloudflare login needed.
        remoteBindings: false,
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            BOT_TOKEN: "123456:TEST-TOKEN",
            WEBHOOK_SECRET: "test-webhook-secret",
            REGISTRATION_CODE: "INVITE123",
            // Keep unit tests fast; production uses wrangler.jsonc (100000).
            PBKDF2_ITERATIONS: "1000",
            // Operational alerts go to this (fake) chat in tests.
            ADMIN_TELEGRAM_ID: "990000001",
          },
        },
      }),
    ],
    test: {
      setupFiles: ["./test/apply-migrations.ts"],
      coverage: {
        provider: "istanbul" as const,
        include: ["src/**/*.ts"],
        reporter: ["text-summary", "text"],
        thresholds: {
          "src/domain/**": { lines: 90, functions: 90, statements: 90, branches: 85 },
          "src/app/auth/**": { lines: 90, functions: 90, statements: 90, branches: 85 },
        },
      },
    },
  };
});
