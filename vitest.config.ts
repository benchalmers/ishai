import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@ishai/core": resolve("packages/core/src/index.ts"),
      "@ishai/codemode": resolve("packages/codemode/src/index.ts"),
      "@ishai/config": resolve("packages/config/src/index.ts"),
      "@ishai/session": resolve("packages/session/src/index.ts"),
      "@ishai/providers": resolve("packages/providers/src/index.ts"),
      "@ishai/prompts": resolve("packages/prompts/src/index.ts"),
      "@ishai/subagents": resolve("packages/subagents/src/index.ts"),
      "@ishai/tools": resolve("packages/tools/src/index.ts"),
      "@ishai/ui": resolve("packages/ui/src/index.ts"),
      "@ishai/cli": resolve("packages/cli/src/index.ts"),
      "@ishai/plugin-mcp": resolve("packages/plugin-mcp/src/index.ts"),
      "@ishai/plugin-webmcp": resolve("packages/plugin-webmcp/src/index.ts"),
      "@ishai/plugin-webui": resolve("packages/plugin-webui/src/index.ts"),
    },
  },
  test: {
    globals: false,
    environment: "node",
    include: ["packages/*/src/**/*.test.ts", "packages/*/test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "lcov"],
      include: ["packages/*/src/**/*.ts"],
      exclude: [
        "packages/*/src/**/*.test.ts",
        "packages/*/src/**/index.ts",
        "packages/*/src/**/types.ts",
        "packages/cli/src/bin.ts",
      ],
      thresholds: {
        lines: 85,
        functions: 85,
        branches: 80,
        statements: 85,
      },
    },
  },
});
