import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    coverage: {
      reporter: ["text", "html"],
      include: ["src/core/**/*.ts"],
      thresholds: {
        statements: 75,
        branches: 60,
        functions: 80,
        lines: 80
      }
    }
  }
});
