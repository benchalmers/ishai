import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@cliai/core": resolve("packages/core/src/index.ts"),
      "@cliai/codemode": resolve("packages/codemode/src/index.ts"),
      "@cliai/config": resolve("packages/config/src/index.ts"),
      "@cliai/session": resolve("packages/session/src/index.ts"),
      "@cliai/providers": resolve("packages/providers/src/index.ts"),
      "@cliai/prompts": resolve("packages/prompts/src/index.ts"),
      "@cliai/subagents": resolve("packages/subagents/src/index.ts"),
      "@cliai/tools": resolve("packages/tools/src/index.ts"),
      "@cliai/ui": resolve("packages/ui/src/index.ts"),
      "@cliai/cli": resolve("packages/cli/src/index.ts"),
      "@cliai/plugin-mcp": resolve("packages/plugin-mcp/src/index.ts"),
      "@cliai/plugin-webmcp": resolve("packages/plugin-webmcp/src/index.ts"),
      "@cliai/plugin-webui": resolve("packages/plugin-webui/src/index.ts"),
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
