import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  analyzeBashCommand,
  createBuiltinTools,
  evaluateToolPolicy,
  isPathInsideDir,
} from "./index.js";

const makeTempDir = async (): Promise<string> =>
  mkdtemp(join(tmpdir(), "cliai-tools-test-"));

describe("@cliai/tools", () => {
  it("evaluates tool permission policy for default, --auto, and --readonly modes", () => {
    const policyConfig = {
      defaultPolicy: "ask" as const,
      policy: {
        read: "allow" as const,
        write: "ask" as const,
        bash: "deny" as const,
      },
    };

    expect(evaluateToolPolicy("read", "read", policyConfig, {})).toBe("allow");
    expect(evaluateToolPolicy("write", "write", policyConfig, {})).toBe("ask");
    expect(evaluateToolPolicy("bash", "exec", policyConfig, {})).toBe("deny");

    expect(evaluateToolPolicy("write", "write", policyConfig, { auto: true })).toBe("allow");
    expect(evaluateToolPolicy("bash", "exec", policyConfig, { auto: true })).toBe("deny");

    expect(evaluateToolPolicy("write", "write", policyConfig, { readonly: true })).toBe("deny");
    expect(evaluateToolPolicy("read", "read", policyConfig, { readonly: true })).toBe("allow");

    // --yolo allows everything, even deny-configured tools
    expect(evaluateToolPolicy("bash", "exec", policyConfig, { yolo: true })).toBe("allow");
    expect(evaluateToolPolicy("write", "write", policyConfig, { readonly: true, yolo: true })).toBe("allow");
  });

  it("allows workspace-scoped write/edit/bash and general web access, while requiring permission for outside-pwd paths and ssh", () => {
    const cwd = join(tmpdir(), "cliai-workspace-sandbox");
    const sandboxConfig = {
      defaultPolicy: "ask" as const,
      workspaceSandbox: true,
      policy: {
        read: "allow" as const,
        write: "ask" as const,
        edit: "ask" as const,
        bash: "ask" as const,
      },
    };

    expect(isPathInsideDir("src/index.ts", cwd)).toBe(true);
    expect(isPathInsideDir("../outside.txt", cwd)).toBe(false);

    // write/edit inside pwd -> allow; outside pwd -> ask
    expect(
      evaluateToolPolicy("write", "write", sandboxConfig, {}, { cwd, args: { path: "src/app.ts" } }),
    ).toBe("allow");
    expect(
      evaluateToolPolicy("edit", "write", sandboxConfig, {}, { cwd, args: { path: "../secret.env" } }),
    ).toBe("ask");

    // bash inside pwd + general web access -> allow
    expect(
      evaluateToolPolicy("bash", "exec", sandboxConfig, {}, { cwd, args: { command: "pnpm test" } }),
    ).toBe("allow");
    expect(
      evaluateToolPolicy(
        "bash",
        "exec",
        sandboxConfig,
        {},
        { cwd, args: { command: "curl -s https://api.github.com/repos/benchalmers/hconfig" } },
      ),
    ).toBe("allow");

    // ssh / scp / sudo -> ask
    expect(
      evaluateToolPolicy(
        "bash",
        "exec",
        sandboxConfig,
        {},
        { cwd, args: { command: "ssh bench@innsmouth uptime" } },
      ),
    ).toBe("ask");
    expect(analyzeBashCommand("echo hi | sudo tee /etc/hosts", cwd).requiresPermission).toBe(true);

    // outside pwd paths in bash -> ask
    expect(
      evaluateToolPolicy(
        "bash",
        "exec",
        sandboxConfig,
        {},
        { cwd, args: { command: "cat ../other-repo/secrets.json" } },
      ),
    ).toBe("ask");
    expect(analyzeBashCommand("ls ~/.ssh", cwd).requiresPermission).toBe(true);
    expect(analyzeBashCommand("cat /etc/passwd", cwd).requiresPermission).toBe(true);

    // --yolo bypasses sandbox and sensitive command checks
    expect(
      evaluateToolPolicy(
        "bash",
        "exec",
        sandboxConfig,
        { yolo: true },
        { cwd, args: { command: "ssh bench@innsmouth uptime" } },
      ),
    ).toBe("allow");
  });

  it("executes read, write, edit, bash, and ask_question built-in tools", async () => {
    const dir = await makeTempDir();
    try {
      const tools = createBuiltinTools({
        askQuestion: async (prompt) => ({
          letAgentDecide: true,
          choice: null,
          customText: `auto-decided:${prompt.question}`,
        }),
        runCliai: async (args) => ({ stdout: `ran:${args.join(" ")}`, stderr: "", exitCode: 0 }),
      });

      const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
      const ctx = { cwd: dir };

      await byName.write!.execute({ path: "sample.txt", content: "hello world\nline two" }, ctx);
      const readOut = await byName.read!.execute({ path: "sample.txt" }, ctx);
      expect(readOut).toContain("hello world");

      await byName.edit!.execute(
        { path: "sample.txt", target: "world", replacement: "cliai" },
        ctx,
      );
      expect(await readFile(join(dir, "sample.txt"), "utf8")).toBe("hello cliai\nline two");

      const bashOut = await byName.bash!.execute({ command: "node -e \"console.log('ok')\"" }, ctx);
      expect(bashOut).toContain("ok");

      const cliaiOut = await byName.cliai!.execute({ args: ["cat", "hi"] }, ctx);
      expect(cliaiOut).toContain("ran:cat hi");

      const qOut = await byName.ask_question!.execute(
        { question: "Pick one", options: ["A", "B"] },
        ctx,
      );
      expect(qOut).toContain("letAgentDecide");

      // Also test line-range reading
      await writeFile(join(dir, "lines.txt"), "1\n2\n3\n4");
      const ranged = await byName.read!.execute(
        { path: "lines.txt", startLine: 2, endLine: 3 },
        ctx,
      );
      expect(ranged).toBe("2\n3");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
