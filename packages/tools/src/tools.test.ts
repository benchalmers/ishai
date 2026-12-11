import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  analyzeBashCommand,
  createBuiltinTools,
  evaluateToolPolicy,
  htmlToReadableText,
  isPathInsideDir,
} from "./index.js";

const makeTempDir = async (): Promise<string> =>
  mkdtemp(join(tmpdir(), "ishai-tools-test-"));

describe("@ishai/tools", () => {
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

    // config.yolo / config.auto / config.readonly act as defaults, overridable via flags
    expect(evaluateToolPolicy("bash", "exec", { ...policyConfig, yolo: true }, {})).toBe("allow");
    expect(evaluateToolPolicy("bash", "exec", { ...policyConfig, yolo: true }, { yolo: false })).toBe("deny");
    expect(evaluateToolPolicy("write", "write", { ...policyConfig, auto: true }, {})).toBe("allow");
    expect(evaluateToolPolicy("write", "write", { ...policyConfig, readonly: true }, {})).toBe("deny");
  });

  it("allows workspace-scoped write/edit/bash and general web access, while requiring permission for outside-pwd paths and ssh", () => {
    const cwd = join(tmpdir(), "ishai-workspace-sandbox");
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

    // Paths inside an activated ('on') skill directory in allowedDirs are permitted for bash
    const skillDir = join(tmpdir(), "ishai-external-skill");
    expect(
      evaluateToolPolicy(
        "bash",
        "exec",
        sandboxConfig,
        {},
        {
          cwd,
          allowedDirs: [skillDir],
          args: { command: `node "${join(skillDir, "scripts", "run.mjs")}"` },
        },
      ),
    ).toBe("allow");
    // Arbitrary external paths outside both cwd and allowedDirs still require permission
    expect(
      evaluateToolPolicy(
        "bash",
        "exec",
        sandboxConfig,
        {},
        {
          cwd,
          allowedDirs: [skillDir],
          args: { command: "cat ../other-repo/secrets.json" },
        },
      ),
    ).toBe("ask");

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
        runIshai: async (args) => ({ stdout: `ran:${args.join(" ")}`, stderr: "", exitCode: 0 }),
      });

      const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
      const ctx = { cwd: dir };

      await byName.write!.execute({ path: "sample.txt", content: "hello world\nline two" }, ctx);
      const readOut = await byName.read!.execute({ path: "sample.txt" }, ctx);
      expect(readOut).toContain("hello world");

      await byName.edit!.execute(
        { path: "sample.txt", target: "world", replacement: "ishai" },
        ctx,
      );
      expect(await readFile(join(dir, "sample.txt"), "utf8")).toBe("hello ishai\nline two");

      const bashOut = await byName.bash!.execute({ command: "node -e \"console.log('ok')\"" }, ctx);
      expect(bashOut).toContain("ok");

      const ishaiOut = await byName.ishai!.execute({ args: ["cat", "hi"] }, ctx);
      expect(ishaiOut).toContain("ran:cat hi");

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

      // glob & grep tools
      await mkdir(join(dir, "src", "components"), { recursive: true });
      await writeFile(join(dir, "src", "app.ts"), "export const greet = () => 'hello ishai';\n");
      await writeFile(join(dir, "src", "components", "Card.tsx"), "export const Card = () => 'hello card';\n");
      await writeFile(join(dir, "src", "styles.css"), ".card { color: red; }\n");

      const globOut = await byName.glob!.execute({ pattern: "**/*.ts" }, ctx);
      expect(globOut).toBe("src/app.ts");

      // glob brace expansion {ts,tsx}
      const braceGlobOut = await byName.glob!.execute({ pattern: "src/**/*.{ts,tsx}" }, ctx);
      expect(braceGlobOut.split("\n").sort()).toEqual([
        "src/app.ts",
        "src/components/Card.tsx",
      ]);

      // glob no-match returns explicit message instead of empty string
      const emptyGlobOut = await byName.glob!.execute({ pattern: "**/*.rs" }, ctx);
      expect(emptyGlobOut).toContain("no matches");

      const grepOut = await byName.grep!.execute(
        { pattern: "hello ishai", include: "**/*.ts" },
        ctx,
      );
      expect(grepOut).toContain("src/app.ts:1:");

      // grep basename include (*.tsx, *.{ts,tsx}) matches nested files
      const grepBasenameOut = await byName.grep!.execute(
        { pattern: "hello card", include: "*.tsx" },
        ctx,
      );
      expect(grepBasenameOut).toContain("src/components/Card.tsx:1:");

      const grepBraceOut = await byName.grep!.execute(
        { pattern: "hello", include: "*.{ts,tsx}" },
        ctx,
      );
      expect(grepBraceOut).toContain("src/app.ts:1:");
      expect(grepBraceOut).toContain("src/components/Card.tsx:1:");

      // bash tool description explicitly names the shell and cwd behavior
      expect(byName.bash!.description).toMatch(/cmd\.exe|\/bin\/sh|pwsh|bash/i);
      expect(byName.bash!.description).toMatch(/working directory/i);

      // web_fetch tool with HTML stripping
      expect(htmlToReadableText("<h1>Title</h1><script>evil()</script><p>Body &amp; text</p>")).toBe(
        "Title\nBody & text",
      );

      const srv = createServer((req, res) => {
        if (req.url === "/plain") {
          res.writeHead(200, { "content-type": "text/plain" });
          res.end("abcdefghij");
          return;
        }
        if (req.url === "/missing") {
          res.writeHead(404);
          res.end("not found");
          return;
        }
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end("<html><body><h1>Docs</h1><style>body{}</style><p>Hello web!</p></body></html>");
      });
      await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
      const { port } = srv.address() as AddressInfo;
      try {
        const fetched = await byName.web_fetch!.execute(
          { url: `http://127.0.0.1:${port}/page` },
          ctx,
        );
        expect(fetched).toContain("Docs");
        expect(fetched).toContain("Hello web!");
        expect(fetched).not.toContain("body{}");

        const truncated = await byName.web_fetch!.execute(
          { url: `http://127.0.0.1:${port}/plain`, maxChars: 5 },
          ctx,
        );
        expect(truncated).toContain("...[truncated]");

        await expect(
          byName.web_fetch!.execute({ url: `http://127.0.0.1:${port}/missing` }, ctx),
        ).rejects.toThrow(/HTTP 404/);
        await expect(
          byName.web_fetch!.execute({ url: "ftp://example.com/file" }, ctx),
        ).rejects.toThrow(/Unsupported URL protocol/);
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()));
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
