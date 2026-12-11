import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { createConfigArea, loadSecrets, saveSecret } from "@ishai/config";
import { createCliProgram, type CliRuntimeDeps } from "./index.js";
import { parseScalarValue } from "./io.js";
import { prepareMcpConnection, saveMcpOAuthMeta } from "./mcp-auth.js";

const makeTempDir = async (): Promise<string> =>
  mkdtemp(join(tmpdir(), "ishai-cli-test-"));

const runCli = async (
  args: readonly string[],
  options: {
    readonly cwd: string;
    readonly homeDir?: string;
    readonly stdinText?: string;
    readonly overrides?: Partial<CliRuntimeDeps>;
  },
): Promise<{ readonly stdout: string; readonly stderr: string }> => {
  const outChunks: string[] = [];
  const errChunks: string[] = [];
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const stdin = new PassThrough();

  stdout.on("data", (chunk: Buffer) => outChunks.push(chunk.toString("utf8")));
  stderr.on("data", (chunk: Buffer) => errChunks.push(chunk.toString("utf8")));

  if (options.stdinText !== undefined) {
    stdin.end(options.stdinText);
  } else {
    stdin.end();
  }

  const program = createCliProgram({
    cwd: options.cwd,
    homeDir: options.homeDir ?? options.cwd,
    env: {},
    stdin,
    stdout,
    stderr,
    isTTY: false,
    ...options.overrides,
  });

  program.exitOverride();
  await program.parseAsync(["node", "ishai", ...args]);

  return {
    stdout: outChunks.join(""),
    stderr: errChunks.join(""),
  };
};

describe("@ishai/cli integration", () => {
  it("manages config, providers, and plugins via CLI subcommands", async () => {
    const dir = await makeTempDir();
    const cfg = join(dir, ".ishai");
    try {
      await runCli(["--config", cfg, "config", "set", "defaultModel", "gpt-4o"], { cwd: dir });
      await runCli(["--config", cfg, "config", "set", "tools.policy.bash", "allow"], { cwd: dir });
      const getRes = await runCli(["--config", cfg, "config", "get", "defaultModel"], { cwd: dir });
      expect(getRes.stdout.trim()).toBe("gpt-4o");
      const getMissing = await runCli(["--config", cfg, "config", "get", "does.not.exist"], { cwd: dir });
      expect(getMissing.stdout).toBe("");

      await runCli(
        [
          "--config",
          cfg,
          "provider",
          "add",
          "bifrost",
          "--type",
          "openai-compat",
          "--base-url",
          "https://gw.foundering.biz/v1",
          "--api-key",
          "env:BIFROST_KEY",
          "--default-model",
          "gpt-4o",
        ],
        { cwd: dir },
      );
      await runCli(["--config", cfg, "provider", "default", "bifrost"], { cwd: dir });
      const listProviders = await runCli(["--config", cfg, "provider", "list", "--json"], {
        cwd: dir,
      });
      const listProvidersText = await runCli(["--config", cfg, "provider", "list"], {
        cwd: dir,
      });
      expect(listProvidersText.stdout).toContain("* bifrost");
      const parsedProviders = JSON.parse(listProviders.stdout) as {
        defaultProvider: string;
        providers: Record<string, unknown>;
      };
      expect(parsedProviders.defaultProvider).toBe("bifrost");
      expect(parsedProviders.providers.bifrost).toBeDefined();

      await runCli(["--config", cfg, "plugin", "add", "./my-plugin.js"], { cwd: dir });
      await runCli(["--config", cfg, "plugin", "off", "./my-plugin.js"], { cwd: dir });
      const listPluginsText = await runCli(["--config", cfg, "plugin", "list"], { cwd: dir });
      expect(listPluginsText.stdout).toContain("[off]");
      const listPlugins = await runCli(["--config", cfg, "plugin", "list", "--json"], {
        cwd: dir,
      });
      const pluginsJson = JSON.parse(listPlugins.stdout) as Record<string, { enabled: boolean }>;
      expect(pluginsJson["./my-plugin.js"]?.enabled).toBe(false);

      await runCli(["--config", cfg, "plugin", "on", "./my-plugin.js"], { cwd: dir });
      await runCli(["--config", cfg, "plugin", "remove", "./my-plugin.js"], { cwd: dir });
      const pathRes = await runCli(["--config", cfg, "config", "path"], { cwd: dir });
      expect(pathRes.stdout).toContain(".ishai");
      const listCfg = await runCli(["--config", cfg, "config", "list"], { cwd: dir });
      expect(listCfg.stdout).toContain("bifrost");
      await runCli(["--config", cfg, "config", "unset", "defaultModel"], { cwd: dir });
      await runCli(["--config", cfg, "provider", "remove", "bifrost"], { cwd: dir });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("exposes composable prompt, agents-md, skills, and format commands", async () => {
    const dir = await makeTempDir();
    const cfg = join(dir, ".ishai");
    try {
      const skillDir = join(dir, ".agents", "skills", "audit");
      await mkdir(skillDir, { recursive: true });
      await writeFile(join(dir, "AGENTS.md"), "PROJECT RULE 1");
      await writeFile(
        join(skillDir, "SKILL.md"),
        "---\nname: audit\ndescription: Audit code\n---\nCheck security.",
      );
      await writeFile(join(skillDir, "check.mjs"), "console.log('audit-ok');");

      const agentsRes = await runCli(["--config", cfg, "agents-md"], { cwd: dir });
      expect(agentsRes.stdout).toContain("PROJECT RULE 1");

      // Enabled by default -> header only (not full body)
      const skillsGen = await runCli(["--config", cfg, "skills", "generate"], { cwd: dir });
      expect(skillsGen.stdout).toContain("audit");
      expect(skillsGen.stdout).toContain("Audit code");
      expect(skillsGen.stdout).not.toContain("Check security.");

      const skillsList = await runCli(["--config", cfg, "skills", "list", "--json"], { cwd: dir });
      expect(skillsList.stdout).toContain("audit");
      const skillsListText = await runCli(["--config", cfg, "skills", "list"], { cwd: dir });
      expect(skillsListText.stdout).toContain("audit");

      // Turning skill 'on' includes full SKILL.md body
      await runCli(["--config", cfg, "skills", "on", "audit"], { cwd: dir });
      const skillsGenOn = await runCli(["--config", cfg, "skills", "generate"], { cwd: dir });
      expect(skillsGenOn.stdout).toContain("Check security.");

      // Turning skill 'off' returns to header-only
      await runCli(["--config", cfg, "skills", "off", "audit"], { cwd: dir });
      const skillsGenOff = await runCli(["--config", cfg, "skills", "generate"], { cwd: dir });
      expect(skillsGenOff.stdout).toContain("audit");
      expect(skillsGenOff.stdout).not.toContain("Check security.");

      // Disabling removes even header
      await runCli(["--config", cfg, "skills", "disable", "audit"], { cwd: dir });
      const skillsGenDisabled = await runCli(["--config", cfg, "skills", "generate"], { cwd: dir });
      expect(skillsGenDisabled.stdout).not.toContain("audit");
      await runCli(["--config", cfg, "skills", "enable", "audit"], { cwd: dir });
      await runCli(["--config", cfg, "skills", "on", "audit"], { cwd: dir });

      const skillExec = await runCli(["--config", cfg, "skills", "exec", "audit", "check.mjs"], {
        cwd: dir,
      });
      expect(skillExec.stdout.trim()).toBe("audit-ok");

      const rendered = await runCli(["--config", cfg, "prompt", "render"], { cwd: dir });
      expect(rendered.stdout).toContain("PROJECT RULE 1");
      expect(rendered.stdout).toContain("Check security.");

      const formatted = await runCli(["format"], {
        cwd: dir,
        stdinText: `${JSON.stringify({ type: "tool-call", id: "1", name: "read", args: { path: "x.ts" } })}\n`,
      });
      expect(formatted.stdout).toContain("[tool] read");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("runs `ishai cat`, `ishai agent` (resume-by-default + branching), and `ishai steer`", async () => {
    const dir = await makeTempDir();
    const cfg = join(dir, ".ishai");
    try {
      await runCli(
        [
          "--config",
          cfg,
          "provider",
          "add",
          "mock",
          "--type",
          "openai-compat",
          "--base-url",
          "https://example.com/v1",
          "--default-model",
          "mock-1",
        ],
        { cwd: dir },
      );
      await runCli(["--config", cfg, "provider", "default", "mock"], { cwd: dir });

      const catRes = await runCli(["--config", cfg, "cat"], {
        cwd: dir,
        stdinText: "Hello cat",
        overrides: {
          streamCat: async ({ prompt, onTextDelta }) => {
            const reply = `cat:${prompt}`;
            onTextDelta(reply);
            return reply;
          },
        },
      });
      expect(catRes.stdout).toBe("cat:Hello cat");

      await writeFile(join(dir, "prompt.txt"), "From file");
      const catFile = await runCli(["--config", cfg, "cat", "prompt.txt", "--json"], {
        cwd: dir,
        overrides: {
          streamCat: async ({ prompt, onTextDelta }) => {
            onTextDelta(prompt);
            return prompt;
          },
        },
      });
      expect(JSON.parse(catFile.stdout).text).toBe("From file");

      const agent1 = await runCli(["--config", cfg, "agent", "--json", "First turn"], {
        cwd: dir,
        overrides: {
          createLlm: () => async ({ messages, onTextDelta }) => {
            const reply = `turns:${messages.length}`;
            onTextDelta(reply);
            return { text: reply, toolCalls: [] };
          },
        },
      });
      const parsed1 = JSON.parse(agent1.stdout) as {
        sessionId: string;
        subId: string;
        text: string;
      };
      expect(parsed1.text).toBe("turns:1");

      // Steer the session before next run
      await runCli(["--config", cfg, "steer", "Be concise"], { cwd: dir });

      // Resume-by-default continues the same sessionId and consumes steering
      const agent2 = await runCli(["--config", cfg, "agent", "--json", "Second turn"], {
        cwd: dir,
        overrides: {
          createLlm: () => async ({ messages, onTextDelta }) => {
            const sawSteer = messages.some((m) => m.content.includes("Be concise"));
            const reply = `turns:${messages.length}:steer=${sawSteer}`;
            onTextDelta(reply);
            return { text: reply, toolCalls: [] };
          },
        },
      });
      const parsed2 = JSON.parse(agent2.stdout) as {
        sessionId: string;
        subId: string;
        text: string;
      };
      expect(parsed2.sessionId).toBe(parsed1.sessionId);
      expect(parsed2.text).toBe("turns:4:steer=true");

      // Branch from parsed1.subId with --from and --jsonl
      const branched = await runCli(
        [
          "--config",
          cfg,
          "agent",
          "--from",
          parsed1.subId,
          "--jsonl",
          "--auto",
          "--system-raw",
          "raw sys",
          "Branch turn",
        ],
        {
          cwd: dir,
          overrides: {
            createLlm: () => async ({ messages, onTextDelta }) => {
              const reply = `branch-turns:${messages.length}`;
              onTextDelta(reply);
              return { text: reply, toolCalls: [] };
            },
          },
        },
      );
      expect(branched.stdout).toContain("branch-turns:3");

      // Plain text streaming agent run + headless pause/answer
      const plainRun = await runCli(
        ["--config", cfg, "agent", "--new", "--autonomous", "Plain run"],
        {
          cwd: dir,
          overrides: {
            createLlm: () => async ({ onTextDelta }) => {
              onTextDelta("streamed-ok");
              return { text: "streamed-ok", toolCalls: [] };
            },
          },
        },
      );
      expect(plainRun.stdout).toBe("streamed-ok");
      expect(plainRun.stderr).toContain("[ishai] session=");
      expect(plainRun.stderr).not.toContain("[webui]");

      // Explicit opt-in: `ishai agent --webui` starts inline Web UI and closes cleanly
      const webUiRun = await runCli(
        ["--config", cfg, "agent", "--webui", "Hello webui flag"],
        {
          cwd: dir,
          overrides: {
            createLlm: () => async ({ onTextDelta }) => {
              onTextDelta("webui-ok");
              return { text: "webui-ok", toolCalls: [] };
            },
          },
        },
      );
      expect(webUiRun.stdout).toBe("webui-ok");
      expect(webUiRun.stderr).toContain("[webui] listening at http://127.0.0.1:");

      // Global --debug flag emits timestamped debug logs on stderr without polluting stdout
      const debugCat = await runCli(["--config", cfg, "--debug", "cat"], {
        cwd: dir,
        stdinText: "dbg-cat",
        overrides: {
          streamCat: async ({ prompt, onTextDelta }) => {
            onTextDelta(`ok:${prompt}`);
            return `ok:${prompt}`;
          },
        },
      });
      expect(debugCat.stdout).toBe("ok:dbg-cat");
      expect(debugCat.stderr).toContain("[debug ");
      expect(debugCat.stderr).toContain("cat: invoking model");
      expect(debugCat.stderr).toContain("cat: completed");

      let dbgStep = 0;
      const debugAgent = await runCli(
        ["--config", cfg, "--debug", "agent", "--auto", "Debug run"],
        {
          cwd: dir,
          overrides: {
            createLlm: () => async ({ onTextDelta }) => {
              dbgStep += 1;
              if (dbgStep === 1) {
                return {
                  text: "",
                  toolCalls: [{ id: "dbg-tc-1", name: "read", args: { path: "prompt.txt" } }],
                };
              }
              onTextDelta("debug-done");
              return { text: "debug-done", toolCalls: [] };
            },
          },
        },
      );
      expect(debugAgent.stdout).toBe("debug-done");
      expect(debugAgent.stderr).toContain("kernel: plugins started");
      expect(debugAgent.stderr).toContain("llm: request started");
      expect(debugAgent.stderr).toContain("tool: executing");
      expect(debugAgent.stderr).toContain("tool: finished");
      expect(debugAgent.stderr).toContain("turn: completed");

      // --format flag on cat and agent (equivalent to piping through `ishai format`)
      const fmtCat = await runCli(["--config", cfg, "cat", "--format"], {
        cwd: dir,
        stdinText: "fmt-cat",
        overrides: {
          streamCat: async ({ onTextDelta }) => {
            onTextDelta("formatted-cat-reply");
            return "formatted-cat-reply";
          },
        },
      });
      expect(fmtCat.stdout).toBe("formatted-cat-reply");

      let fmtStep = 0;
      const fmtAgent = await runCli(
        ["--config", cfg, "agent", "--format", "--auto", "Formatted run"],
        {
          cwd: dir,
          overrides: {
            createLlm: () => async ({ onTextDelta }) => {
              fmtStep += 1;
              if (fmtStep === 1) {
                return {
                  text: "",
                  toolCalls: [{ id: "fmt-tc-1", name: "read", args: { path: "prompt.txt" } }],
                };
              }
              onTextDelta("formatted-agent-reply");
              return { text: "formatted-agent-reply", toolCalls: [] };
            },
          },
        },
      );
      expect(fmtAgent.stdout).toContain("[session]");
      expect(fmtAgent.stdout).toContain("[tool] read");
      expect(fmtAgent.stdout).toContain("[result] read");
      expect(fmtAgent.stdout).toContain("formatted-agent-reply");

      // Code Mode: standalone commands + agent system prompt injection + --no-codemode
      const cmPrompt = await runCli(["--config", cfg, "codemode", "prompt"], { cwd: dir });
      expect(cmPrompt.stdout).toContain("Code Mode");
      expect(cmPrompt.stdout).toContain("tools.read");

      const cmExec = await runCli(
        ["--config", cfg, "codemode", "exec", "return await tools.read({ path: 'prompt.txt' });"],
        { cwd: dir },
      );
      expect(JSON.parse(cmExec.stdout).value).toBe("From file");

      let sawCodemodePrompt = false;
      let cmStep = 0;
      const cmAgent = await runCli(["--config", cfg, "agent", "Use codemode"], {
        cwd: dir,
        overrides: {
          createLlm: () => async ({ systemPrompt, onTextDelta }) => {
            if (systemPrompt.includes("Code Mode")) sawCodemodePrompt = true;
            cmStep += 1;
            if (cmStep === 1) {
              return {
                text: "",
                toolCalls: [
                  {
                    id: "cm-1",
                    name: "codemode",
                    args: { code: "return (await tools.read({ path: 'prompt.txt' })).toUpperCase();" },
                  },
                ],
              };
            }
            onTextDelta("cm-agent-ok");
            return { text: "cm-agent-ok", toolCalls: [] };
          },
        },
      });
      expect(sawCodemodePrompt).toBe(true);
      expect(cmAgent.stdout).toBe("cm-agent-ok");

      let sawPromptWhenDisabled = true;
      await runCli(["--config", cfg, "agent", "--no-codemode", "No codemode"], {
        cwd: dir,
        overrides: {
          createLlm: () => async ({ systemPrompt, onTextDelta }) => {
            sawPromptWhenDisabled = systemPrompt.includes("Code Mode");
            onTextDelta("ok");
            return { text: "ok", toolCalls: [] };
          },
        },
      });
      expect(sawPromptWhenDisabled).toBe(false);

      // Subagents: standalone commands + agent system prompt injection + --no-subagents
      const saPrompt = await runCli(["--config", cfg, "subagent", "prompt"], { cwd: dir });
      expect(saPrompt.stdout).toContain("subagent_spawn");
      expect(saPrompt.stdout).toContain("worktree");

      const saList = await runCli(["--config", cfg, "subagent", "list", "--json"], { cwd: dir });
      expect(JSON.parse(saList.stdout)).toEqual([]);

      let sawSubagentsPrompt = false;
      await runCli(["--config", cfg, "agent", "Check subagents prompt"], {
        cwd: dir,
        overrides: {
          createLlm: () => async ({ systemPrompt, onTextDelta }) => {
            if (systemPrompt.includes("subagent_spawn")) sawSubagentsPrompt = true;
            onTextDelta("ok");
            return { text: "ok", toolCalls: [] };
          },
        },
      });
      expect(sawSubagentsPrompt).toBe(true);

      let sawSubagentsWhenDisabled = true;
      await runCli(["--config", cfg, "agent", "--no-subagents", "No subagents"], {
        cwd: dir,
        overrides: {
          createLlm: () => async ({ systemPrompt, onTextDelta }) => {
            sawSubagentsWhenDisabled = systemPrompt.includes("subagent_spawn");
            onTextDelta("ok");
            return { text: "ok", toolCalls: [] };
          },
        },
      });
      expect(sawSubagentsWhenDisabled).toBe(false);

      // End-to-end CLI continuation check & --no-verify-completion
      let contCall = 0;
      const contRun = await runCli(
        ["--config", cfg, "--debug", "agent", "--max-continuations", "2", "Finish two steps"],
        {
          cwd: dir,
          overrides: {
            createLlm: () => async ({ systemPrompt, onTextDelta }) => {
              contCall += 1;
              if (systemPrompt.includes("strict completion verifier")) {
                return {
                  text:
                    contCall === 2
                      ? JSON.stringify({ status: "continue", reason: "step 2 remaining" })
                      : JSON.stringify({ status: "complete", reason: "all done" }),
                  toolCalls: [],
                };
              }
              const reply = contCall === 1 ? "Step 1 done." : "Step 2 done.";
              onTextDelta(reply);
              return { text: reply, toolCalls: [] };
            },
          },
        },
      );
      expect(contRun.stdout).toContain("Step 2 done.");
      expect(contRun.stderr).toContain("[continue]");
      expect(contRun.stderr).toContain("goal-check");

      let noVerifyCalls = 0;
      await runCli(["--config", cfg, "agent", "--no-verify-completion", "Quick reply"], {
        cwd: dir,
        overrides: {
          createLlm: () => async ({ onTextDelta }) => {
            noVerifyCalls += 1;
            onTextDelta("quick");
            return { text: "quick", toolCalls: [] };
          },
        },
      });
      expect(noVerifyCalls).toBe(1);

      // Session inspection, compaction, attachments, and shell completions
      const sessList = await runCli(["--config", cfg, "session", "list"], { cwd: dir });
      expect(sessList.stdout).toContain(parsed1.sessionId);
      const sessListJson = await runCli(["--config", cfg, "session", "list", "--json"], { cwd: dir });
      expect(JSON.parse(sessListJson.stdout).sessions.length).toBeGreaterThan(0);

      const sessShow = await runCli(["--config", cfg, "session", "show", parsed1.sessionId], {
        cwd: dir,
      });
      expect(sessShow.stdout).toContain(`Session: ${parsed1.sessionId}`);
      const sessShowJson = await runCli(
        ["--config", cfg, "session", "show", parsed1.sessionId, "--json"],
        { cwd: dir },
      );
      expect(JSON.parse(sessShowJson.stdout).meta.sessionId).toBe(parsed1.sessionId);

      const sessTree = await runCli(["--config", cfg, "session", "tree", parsed1.sessionId], {
        cwd: dir,
      });
      expect(sessTree.stdout).toContain(parsed1.subId);

      const sessExport = await runCli(["--config", cfg, "session", "export", parsed1.sessionId], {
        cwd: dir,
      });
      expect(sessExport.stdout).toContain(`# ishai Session \`${parsed1.sessionId}\``);

      const compacted = await runCli(
        ["--config", cfg, "compact", "--session", parsed1.sessionId, "--json"],
        {
          cwd: dir,
          overrides: {
            streamCat: async () => "Compacted summary!",
          },
        },
      );
      expect(JSON.parse(compacted.stdout).summary).toBe("Compacted summary!");

      await writeFile(join(dir, "pic.png"), Buffer.from([137, 80, 78, 71]));
      await writeFile(join(dir, "doc.pdf"), Buffer.from("%PDF-1.4"));
      const catAttach = await runCli(
        ["--config", cfg, "cat", "--attach", "prompt.txt", "--attach", "pic.png", "--attach", "doc.pdf"],
        {
          cwd: dir,
          stdinText: "See attached",
          overrides: {
            streamCat: async ({ attachments, onTextDelta }) => {
              const out = `attached:${attachments?.map((a) => a.kind).join(",") ?? ""}`;
              onTextDelta(out);
              return out;
            },
          },
        },
      );
      expect(catAttach.stdout).toBe("attached:text,image,file");

      const bashComp = await runCli(["completion", "bash"], { cwd: dir });
      expect(bashComp.stdout).toContain("complete -F _ishai_completions ishai");
      const zshComp = await runCli(["completion", "zsh"], { cwd: dir });
      expect(zshComp.stdout).toContain("#compdef ishai");
      const pwshComp = await runCli(["completion", "pwsh"], { cwd: dir });
      expect(pwshComp.stdout).toContain("Register-ArgumentCompleter");
      await expect(runCli(["completion", "fish"], { cwd: dir })).rejects.toThrow(/Unsupported shell/);

      await runCli(["--config", cfg, "session", "delete", parsed1.sessionId], { cwd: dir });

      // Test pause-mode pending question + `ishai answer --decide`
      await runCli(
        ["--config", cfg, "config", "set", "ui.nonInteractiveQuestionMode", "pause"],
        { cwd: dir },
      );
      let askStep = 0;
      await runCli(["--config", cfg, "agent", "--auto", "Ask me"], {
        cwd: dir,
        overrides: {
          createLlm: () => async ({ onTextDelta }) => {
            askStep += 1;
            if (askStep === 1) {
              return {
                text: "",
                toolCalls: [
                  {
                    id: "q1",
                    name: "ask_question",
                    args: { question: "Pick one?", options: ["A", "B"] },
                  },
                ],
              };
            }
            onTextDelta("asked");
            return { text: "asked", toolCalls: [] };
          },
        },
      });

      const answered = await runCli(["--config", cfg, "answer", "--decide", "--json"], {
        cwd: dir,
      });
      expect(JSON.parse(answered.stdout).answer.letAgentDecide).toBe(true);

      // Scalar parsing branches
      expect(parseScalarValue("true")).toBe(true);
      expect(parseScalarValue("false")).toBe(false);
      expect(parseScalarValue("null")).toBeNull();
      expect(parseScalarValue("42")).toBe(42);
      expect(parseScalarValue('{"a":1}')).toEqual({ a: 1 });
      expect(parseScalarValue("{bad}")).toBe("{bad}");

      // Error & secret storage branches
      await runCli(
        ["--config", cfg, "provider", "add", "rawp", "--type", "openai", "--api-key", "sk-raw"],
        { cwd: dir },
      );
      await expect(
        runCli(["--config", cfg, "provider", "default", "nope"], { cwd: dir }),
      ).rejects.toThrow(/not configured/);
      await expect(
        runCli(["--config", cfg, "plugin", "on", "nope"], { cwd: dir }),
      ).rejects.toThrow(/not registered/);
      await expect(
        runCli(["--config", cfg, "skills", "exec", "nope", "run.mjs"], { cwd: dir }),
      ).rejects.toThrow(/not found/);
      await expect(
        runCli(["--config", cfg, "answer", "1"], { cwd: dir }),
      ).rejects.toThrow(/No pending question/);

      const steerJson = await runCli(["--config", cfg, "steer", "--abort", "--json", "stop"], {
        cwd: dir,
      });
      expect(JSON.parse(steerJson.stdout).abort).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("manages MCP and WebMCP configuration via CLI subcommands", async () => {
    const dir = await makeTempDir();
    const cfg = join(dir, ".hconfig");
    try {
      await runCli(["--config", cfg, "mcp", "add", "docs", "--http", "https://mcp.example.com"], {
        cwd: dir,
      });
      await runCli(["--config", cfg, "mcp", "add", "local", "--stdio", "node server.js"], {
        cwd: dir,
      });

      const listText = await runCli(["--config", cfg, "mcp", "list"], { cwd: dir });
      expect(listText.stdout).toContain("docs (http)");
      expect(listText.stdout).toContain("local (stdio)");

      const listJson = await runCli(["--config", cfg, "mcp", "list", "--json"], { cwd: dir });
      expect(JSON.parse(listJson.stdout).docs.url).toBe("https://mcp.example.com");

      await runCli(["--config", cfg, "mcp", "remove", "local"], { cwd: dir });

      const webmcpConnect = await runCli(
        ["--config", cfg, "webmcp", "connect", "--cdp", "http://127.0.0.1:9333", "--no-check"],
        { cwd: dir },
      );
      expect(webmcpConnect.stdout.trim()).toBe("http://127.0.0.1:9333");

      await expect(runCli(["--config", cfg, "mcp", "add", "bad"], { cwd: dir })).rejects.toThrow(
        /Specify either/,
      );
      await expect(runCli(["--config", cfg, "mcp", "tools", "missing"], { cwd: dir })).rejects.toThrow(
        /not configured/,
      );
      await expect(
        runCli(["--config", cfg, "mcp", "call", "missing", "t"], { cwd: dir }),
      ).rejects.toThrow(/not configured/);

      // Test live `ishai mcp login/tools/call/logout` against a local HTTP MCP server
      let seenAuthHeader: string | undefined;
      const mcpSrv = createServer((req, res) => {
        seenAuthHeader = req.headers.authorization;
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            id?: number;
            method: string;
          };
          if (body.id === undefined) {
            res.writeHead(202);
            res.end();
            return;
          }
          const result =
            body.method === "initialize"
              ? { protocolVersion: "2025-03-26", capabilities: {} }
              : body.method === "tools/list"
                ? { tools: [{ name: "hello", description: "Say hi" }] }
                : { content: [{ type: "text", text: "hi-from-cli-mcp" }] };
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
        });
      });
      await new Promise<void>((resolve) => mcpSrv.listen(0, "127.0.0.1", resolve));
      const { port } = mcpSrv.address() as AddressInfo;
      try {
        await runCli(
          ["--config", cfg, "mcp", "add", "live", "--http", `http://127.0.0.1:${port}/mcp`],
          { cwd: dir },
        );
        const loginOut = await runCli(
          ["--config", cfg, "mcp", "login", "live", "--token", "secret-bearer-42"],
          { cwd: dir },
        );
        expect(loginOut.stdout).toContain('Logged in to MCP server "live"');

        await runCli(["--config", cfg, "mcp", "remove", "docs"], { cwd: dir });
        const toolsOut = await runCli(["--config", cfg, "mcp", "tools", "live"], { cwd: dir });
        expect(toolsOut.stdout).toContain("live:hello");
        expect(seenAuthHeader).toBe("Bearer secret-bearer-42");
        const allToolsOut = await runCli(["--config", cfg, "mcp", "tools"], { cwd: dir });
        expect(allToolsOut.stdout).toContain("live:hello");
        const toolsJson = await runCli(["--config", cfg, "mcp", "tools", "live", "--json"], {
          cwd: dir,
        });
        expect(toolsJson.stdout).toContain("hello");
        const callOut = await runCli(
          ["--config", cfg, "mcp", "call", "live", "hello", "--args", "{}"],
          { cwd: dir },
        );
        expect(callOut.stdout.trim()).toBe("hi-from-cli-mcp");

        const logoutOut = await runCli(["--config", cfg, "mcp", "logout", "live"], { cwd: dir });
        expect(logoutOut.stdout).toContain('Logged out of MCP server "live"');

        // Also test --token-stdin + custom header + --json
        const stdinLogin = await runCli(
          ["--config", cfg, "--json", "mcp", "login", "live", "--token-stdin", "--header", "X-Api-Key"],
          { cwd: dir, stdinText: "stdin-key-77\n" },
        );
        expect(JSON.parse(stdinLogin.stdout).authenticated).toBe(true);
        const logoutJson = await runCli(["--config", cfg, "--json", "mcp", "logout", "live"], {
          cwd: dir,
        });
        expect(JSON.parse(logoutJson.stdout).authenticated).toBe(false);

        await expect(
          runCli(["--config", cfg, "mcp", "login", "missing", "--token", "x"], { cwd: dir }),
        ).rejects.toThrow(/not configured/);
        await runCli(["--config", cfg, "mcp", "add", "std", "--stdio", "node s.js"], { cwd: dir });
        await expect(
          runCli(["--config", cfg, "mcp", "login", "std", "--token", "x"], { cwd: dir }),
        ).rejects.toThrow(/does not support HTTP login/);
        await expect(
          runCli(["--config", cfg, "mcp", "logout", "missing"], { cwd: dir }),
        ).rejects.toThrow(/not configured/);

        // Test prepareMcpConnection proactive + reactive 401 OAuth token refresh
        const oauthSrv = createServer((req, res) => {
          if (req.url === "/token" && req.method === "POST") {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                access_token: "auto-refreshed-tok",
                token_type: "Bearer",
                refresh_token: "auto-refreshed-rt",
                expires_in: 3600,
              }),
            );
            return;
          }
          res.writeHead(404);
          res.end();
        });
        await new Promise<void>((resolve) => oauthSrv.listen(0, "127.0.0.1", resolve));
        const oauthPort = (oauthSrv.address() as AddressInfo).port;
        try {
          const area = await createConfigArea({ configDir: cfg });
          await saveSecret(area, "mcp:live:token", "stale-tok");
          await saveSecret(area, "mcp:live:refresh_token", "rt-1");
          await saveMcpOAuthMeta(area, "live", {
            tokenEndpoint: `http://127.0.0.1:${oauthPort}/token`,
            clientId: "cid",
            expiresAt: Date.now() - 1000, // already expired -> triggers proactive refresh
          });

          const prep = await prepareMcpConnection({
            area,
            serverName: "live",
            cfg: {
              transport: "http",
              url: `http://127.0.0.1:${oauthPort}/mcp`,
              headers: { Authorization: "Bearer secret:mcp:live:token" },
              enabled: true,
            },
            env: {},
          });
          expect(prep.resolvedCfg.transport).toBe("http");
          if (prep.resolvedCfg.transport === "http") {
            expect(prep.resolvedCfg.headers?.Authorization).toBe("Bearer auto-refreshed-tok");
          }
          // Also verify reactive onUnauthorized callback
          const reactiveHeaders = await prep.onUnauthorized?.();
          expect(reactiveHeaders?.Authorization).toBe("Bearer auto-refreshed-tok");
          const saved = await loadSecrets(area);
          expect(saved["mcp:live:refresh_token"]).toBe("auto-refreshed-rt");

          // stdio passthrough & missing refresh token branch
          const stdioPrep = await prepareMcpConnection({
            area,
            serverName: "std",
            cfg: { transport: "stdio", command: "node", args: [], enabled: true },
            env: {},
          });
          expect(stdioPrep.onUnauthorized).toBeUndefined();

          const noRefreshPrep = await prepareMcpConnection({
            area,
            serverName: "norefresh",
            cfg: { transport: "http", url: `http://127.0.0.1:${oauthPort}/mcp`, enabled: true },
            env: {},
          });
          expect(await noRefreshPrep.onUnauthorized?.()).toBeNull();
        } finally {
          await new Promise<void>((resolve) => oauthSrv.close(() => resolve()));
        }
      } finally {
        await new Promise<void>((resolve) => mcpSrv.close(() => resolve()));
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("allows controlling CLI options via config set and overriding them with --no-* flags", async () => {
    const dir = await makeTempDir();
    try {
      const cfg = join(dir, "cfg");
      await runCli(
        [
          "--config",
          cfg,
          "provider",
          "add",
          "mock",
          "--type",
          "openai-compat",
          "--base-url",
          "https://example.com/v1",
          "--default-model",
          "mock-1",
        ],
        { cwd: dir },
      );
      await runCli(["--config", cfg, "provider", "default", "mock"], { cwd: dir });

      // Enable yolo, debug, and json via config set
      await runCli(["--config", cfg, "config", "set", "tools.yolo", "true"], { cwd: dir });
      await runCli(["--config", cfg, "config", "set", "cli.debug", "true"], { cwd: dir });
      await runCli(["--config", cfg, "config", "set", "cli.json", "true"], { cwd: dir });

      // Unknown config key must fail with an explicit error
      await expect(
        runCli(["--config", cfg, "config", "set", "tools.yoolo", "true"], { cwd: dir }),
      ).rejects.toThrow(/unknown config key.*tools\.yoolo/i);

      // Run agent with a sensitive bash command (normally denied in non-TTY) without passing --yolo/--debug/--json
      let step = 0;
      const runFromConfig = await runCli(["--config", cfg, "agent", "test config defaults"], {
        cwd: dir,
        overrides: {
          createLlm: () => async ({ onTextDelta }) => {
            step += 1;
            if (step === 1) {
              return {
                text: "",
                toolCalls: [{ id: "tc-1", name: "bash", args: { command: "node -e \"console.log('yolo-ok')\"" } }],
              };
            }
            onTextDelta("done");
            return { text: "done", toolCalls: [] };
          },
        },
      });

      // cli.debug=true emitted debug logs on stderr
      expect(runFromConfig.stderr).toContain("[debug");
      // cli.json=true emitted JSON on stdout
      const parsed = JSON.parse(runFromConfig.stdout) as { text: string; toolResults: Array<{ isError: boolean; output: string }> };
      expect(parsed.text).toBe("done");
      expect(parsed.toolResults[0]?.isError).toBe(false);
      expect(parsed.toolResults[0]?.output).toContain("yolo-ok");

      // CLI --no-json and --no-debug override config values back off
      const runOverridden = await runCli(
        ["--config", cfg, "--no-debug", "agent", "--no-json", "--no-verify-completion", "override test"],
        {
          cwd: dir,
          overrides: {
            createLlm: () => async ({ onTextDelta }) => {
              onTextDelta("plain-reply");
              return { text: "plain-reply", toolCalls: [] };
            },
          },
        },
      );
      expect(runOverridden.stderr).not.toContain("[debug");
      expect(runOverridden.stdout).toBe("plain-reply");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("supports enabled vs on skills via /<skill> prefix, skill_on tool, subfolder access, and compaction reset", async () => {
    const dir = await makeTempDir();
    try {
      const home = join(dir, "home");
      const work = join(dir, "work");
      const cfg = join(dir, "cfg");
      const skillDir = join(home, ".agents", "skills", "audit");
      await mkdir(join(skillDir, "scripts"), { recursive: true });
      await mkdir(join(skillDir, "refs"), { recursive: true });
      await mkdir(work, { recursive: true });
      await writeFile(
        join(skillDir, "SKILL.md"),
        "---\nname: audit\ndescription: Security audit helper\n---\nFULL AUDIT INSTRUCTIONS",
      );
      await writeFile(join(skillDir, "refs", "checklist.txt"), "CHECKLIST-OK");
      await writeFile(join(skillDir, "scripts", "run.mjs"), "console.log('SKILL-SCRIPT-OK');");

      await runCli(
        [
          "--config",
          cfg,
          "provider",
          "add",
          "mock",
          "--type",
          "openai-compat",
          "--base-url",
          "https://example.com/v1",
          "--default-model",
          "mock-1",
        ],
        { cwd: work, homeDir: home },
      );
      await runCli(["--config", cfg, "provider", "default", "mock"], { cwd: work, homeDir: home });

      // 1. Default agent turn: skill is enabled (header only), NOT on (no full body)
      let seenSys1 = "";
      await runCli(["--config", cfg, "agent", "--no-verify-completion", "hello"], {
        cwd: work,
        homeDir: home,
        overrides: {
          createLlm: () => async ({ systemPrompt, onTextDelta }) => {
            seenSys1 = systemPrompt;
            onTextDelta("hi");
            return { text: "hi", toolCalls: [] };
          },
        },
      });
      expect(seenSys1).toContain("Security audit helper");
      expect(seenSys1).not.toContain("FULL AUDIT INSTRUCTIONS");

      // 2. Agent calls skill_on tool -> returns full SKILL.md and unlocks reading subfolder & running script in external skillDir
      let toolStep = 0;
      const toolRun = await runCli(
        ["--config", cfg, "agent", "--json", "--no-verify-completion", "activate audit and run it"],
        {
          cwd: work,
          homeDir: home,
          overrides: {
            createLlm: () => async ({ onTextDelta }) => {
              toolStep += 1;
              if (toolStep === 1) {
                return {
                  text: "",
                  toolCalls: [{ id: "tc-on", name: "skill_on", args: { name: "audit" } }],
                };
              }
              if (toolStep === 2) {
                return {
                  text: "",
                  toolCalls: [
                    { id: "tc-read", name: "read", args: { path: join(skillDir, "refs", "checklist.txt") } },
                    { id: "tc-exec", name: "bash", args: { command: `node "${join(skillDir, "scripts", "run.mjs")}"` } },
                  ],
                };
              }
              onTextDelta("audited");
              return { text: "audited", toolCalls: [] };
            },
          },
        },
      );
      const parsedToolRun = JSON.parse(toolRun.stdout) as {
        sessionId: string;
        toolResults: Array<{ name: string; isError: boolean; output: string }>;
      };
      expect(parsedToolRun.toolResults[0]?.name).toBe("skill_on");
      expect(parsedToolRun.toolResults[0]?.isError).toBe(false);
      expect(parsedToolRun.toolResults[0]?.output).toContain("FULL AUDIT INSTRUCTIONS");
      expect(parsedToolRun.toolResults[1]?.output).toContain("CHECKLIST-OK");
      expect(parsedToolRun.toolResults[2]?.isError).toBe(false);
      expect(parsedToolRun.toolResults[2]?.output).toContain("SKILL-SCRIPT-OK");

      // 3. Subsequent turn in same session still has full body in system prompt
      let seenSys2 = "";
      await runCli(["--config", cfg, "agent", "--no-verify-completion", "follow up"], {
        cwd: work,
        homeDir: home,
        overrides: {
          createLlm: () => async ({ systemPrompt, onTextDelta }) => {
            seenSys2 = systemPrompt;
            onTextDelta("ok");
            return { text: "ok", toolCalls: [] };
          },
        },
      });
      expect(seenSys2).toContain("FULL AUDIT INSTRUCTIONS");

      // 4. Compacting the session clears 'on' skills
      await runCli(["--config", cfg, "compact"], {
        cwd: work,
        homeDir: home,
        overrides: {
          streamCat: async () => "compacted summary",
        },
      });
      let seenSysAfterCompact = "";
      await runCli(["--config", cfg, "agent", "--no-verify-completion", "after compact"], {
        cwd: work,
        homeDir: home,
        overrides: {
          createLlm: () => async ({ systemPrompt, onTextDelta }) => {
            seenSysAfterCompact = systemPrompt;
            onTextDelta("ok");
            return { text: "ok", toolCalls: [] };
          },
        },
      });
      expect(seenSysAfterCompact).toContain("Security audit helper");
      expect(seenSysAfterCompact).not.toContain("FULL AUDIT INSTRUCTIONS");

      // 5. Typing '/audit ...' at the start of an agent prompt turns it back 'on'
      let seenSysSlash = "";
      let seenUserSlash = "";
      await runCli(["--config", cfg, "agent", "--no-verify-completion", "/audit inspect app"], {
        cwd: work,
        homeDir: home,
        overrides: {
          createLlm: () => async ({ systemPrompt, messages, onTextDelta }) => {
            seenSysSlash = systemPrompt;
            seenUserSlash = messages[messages.length - 1]?.content ?? "";
            onTextDelta("slash-ok");
            return { text: "slash-ok", toolCalls: [] };
          },
        },
      });
      expect(seenSysSlash).toContain("FULL AUDIT INSTRUCTIONS");
      expect(seenUserSlash).toBe("inspect app");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("supports enabled vs on MCP servers via mcp_on tool, /mcp:<server> prefix, and compaction reset", async () => {
    const dir = await makeTempDir();
    const mcpSrv = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          id?: number;
          method: string;
          params?: { name?: string; arguments?: Record<string, unknown> };
        };
        if (body.id === undefined) {
          res.writeHead(202);
          res.end();
          return;
        }
        const result =
          body.method === "initialize"
            ? { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "mock", version: "1.0" } }
            : body.method === "tools/list"
              ? {
                  tools: [
                    { name: "echo", description: "Echo input", inputSchema: { type: "object" } },
                  ],
                }
              : body.method === "tools/call"
                ? { content: [{ type: "text", text: `mcp-ok:${String(body.params?.arguments?.msg ?? "")}` }] }
                : {};
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
      });
    });

    await new Promise<void>((resolve) => mcpSrv.listen(0, "127.0.0.1", resolve));
    const { port } = mcpSrv.address() as AddressInfo;
    try {
      const cfg = join(dir, "cfg");
      await runCli(
        [
          "--config",
          cfg,
          "provider",
          "add",
          "mock",
          "--type",
          "openai-compat",
          "--base-url",
          "https://example.com/v1",
          "--default-model",
          "mock-1",
        ],
        { cwd: dir },
      );
      await runCli(["--config", cfg, "provider", "default", "mock"], { cwd: dir });
      await runCli(
        [
          "--config",
          cfg,
          "mcp",
          "add",
          "demo",
          "--http",
          `http://127.0.0.1:${port}/mcp`,
          "--description",
          "Demo MCP server",
        ],
        { cwd: dir },
      );

      // 1. Default agent turn: demo is enabled (listed in prompt), NOT on (no mcp:demo:echo tool yet)
      let seenTools1: string[] = [];
      let seenSys1 = "";
      await runCli(["--config", cfg, "agent", "--no-verify-completion", "hello"], {
        cwd: dir,
        overrides: {
          createLlm: () => async ({ systemPrompt, tools, onTextDelta }) => {
            seenSys1 = systemPrompt;
            seenTools1 = tools.map((t) => t.name);
            onTextDelta("hi");
            return { text: "hi", toolCalls: [] };
          },
        },
      });
      expect(seenSys1).toContain("Demo MCP server");
      expect(seenTools1).toContain("mcp_on");
      expect(seenTools1).not.toContain("mcp:demo:echo");

      // 2. Agent calls mcp_on -> dynamically registers mcp:demo:echo and calls it on step 2
      let step = 0;
      const runWithTool = await runCli(
        ["--config", cfg, "agent", "--yolo", "--json", "--no-verify-completion", "use demo"],
        {
          cwd: dir,
          overrides: {
            createLlm: () => async ({ tools, onTextDelta }) => {
              step += 1;
              if (step === 1) {
                return { text: "", toolCalls: [{ id: "t1", name: "mcp_on", args: { name: "demo" } }] };
              }
              if (step === 2) {
                expect(tools.map((t) => t.name)).toContain("mcp:demo:echo");
                return {
                  text: "",
                  toolCalls: [{ id: "t2", name: "mcp:demo:echo", args: { msg: "ping" } }],
                };
              }
              onTextDelta("used-mcp");
              return { text: "used-mcp", toolCalls: [] };
            },
          },
        },
      );
      const parsedRun = JSON.parse(runWithTool.stdout) as {
        toolResults: Array<{ name: string; isError: boolean; output: string }>;
      };
      expect(parsedRun.toolResults[0]?.name).toBe("mcp_on");
      expect(parsedRun.toolResults[1]?.output).toContain("mcp-ok:ping");

      // 3. Compact clears onMcpServers -> next turn does not register mcp:demo:echo
      await runCli(["--config", cfg, "compact"], {
        cwd: dir,
        overrides: { streamCat: async () => "summary" },
      });
      let seenToolsAfterCompact: string[] = [];
      await runCli(["--config", cfg, "agent", "--no-verify-completion", "after compact"], {
        cwd: dir,
        overrides: {
          createLlm: () => async ({ tools, onTextDelta }) => {
            seenToolsAfterCompact = tools.map((t) => t.name);
            onTextDelta("ok");
            return { text: "ok", toolCalls: [] };
          },
        },
      });
      expect(seenToolsAfterCompact).not.toContain("mcp:demo:echo");

      // 4. Leading /mcp:demo turns demo back 'on' before step 1
      let seenToolsSlash: string[] = [];
      let seenUserSlash = "";
      await runCli(["--config", cfg, "agent", "--no-verify-completion", "/mcp:demo check status"], {
        cwd: dir,
        overrides: {
          createLlm: () => async ({ tools, messages, onTextDelta }) => {
            seenToolsSlash = tools.map((t) => t.name);
            seenUserSlash = messages[messages.length - 1]?.content ?? "";
            onTextDelta("slash-mcp-ok");
            return { text: "slash-mcp-ok", toolCalls: [] };
          },
        },
      });
      expect(seenToolsSlash).toContain("mcp:demo:echo");
      expect(seenUserSlash).toBe("check status");

      // 5. CLI mcp enable/disable/on/off subcommands work
      await runCli(["--config", cfg, "mcp", "disable", "demo"], { cwd: dir });
      await runCli(["--config", cfg, "mcp", "enable", "demo"], { cwd: dir });
      await runCli(["--config", cfg, "mcp", "on", "demo"], { cwd: dir });
      await runCli(["--config", cfg, "mcp", "off", "demo"], { cwd: dir });
    } finally {
      await new Promise<void>((resolve) => mcpSrv.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    }
  });
});
