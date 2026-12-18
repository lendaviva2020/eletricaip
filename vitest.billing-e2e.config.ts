import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

/**
 * Pagamento ponta a ponta contra Postgres + PostgREST reais.
 * Rode por `scripts/billing/run-billing-e2e.sh` (sobe o banco e o PostgREST).
 */
export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    include: ["src/__tests__/billing-e2e/**/*.test.ts"],
    setupFiles: ["./src/test/setup-env.ts"],
    // Um banco só: os cenários rodam em sequência.
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
