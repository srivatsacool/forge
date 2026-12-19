import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["tools/parity/export.test.ts"] },
});
