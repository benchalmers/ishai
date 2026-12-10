import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { createCliaiKernel } from "@cliai/core";
import { consumeSteering, createSessionStore } from "@cliai/session";
import {
  createSubagentManager,
  createSubagentsPlugin,
  generateSubagentsPrompt,
} from "./index.js";

const execFileAsync = promisify(execFile);

const makeTempDir = async (): Promise<string> =>
  mkdtemp(join(tmpdir(), "cliai-subagent-test-"));

describe("@cliai/subagents", () => {
  it("spawns a background subagent, waits for output, lists status, and steers its session", async () => {
    const dir = await makeTempDir();
    const stateDir = join(dir, "state");
    try {
      // Lightweight mock child process that echoes its prompt argument
      const mockScript = join(dir, "mock-agent.mjs");
      await writeFile(
        mockScript,
        "const args = process.argv.slice(2); process.stdout.write('subagent-result:' + args[args.length - 1]);",
      );

      const manager = createSubagentManager({
        stateDir,
        spawnCommand: process.execPath,
        spawnBaseArgs: [mockScript],
      });

      const spawned = await manager.spawn({
        prompt: "Analyze package.json",
        role: "Researcher",
        cwd: dir,
      });

      expect(spawned.id).toBeTruthy();
      expect(spawned.sessionId).toBeTruthy();
      expect(spawned.role).toBe("Researcher");

      const finished = await manager.wait(spawned.id, { timeoutMs: 5000 });
      expect(finished.status).toBe("completed");
      expect(finished.exitCode).toBe(0);
      expect(finished.resultText).toContain("subagent-result:Analyze package.json");

      const all = await manager.list();
      expect(all.map((r) => r.id)).toContain(spawned.id);

      await manager.steer(spawned.id, "Add extra detail");
      const store = createSessionStore(stateDir);
      const steered = await consumeSteering(store, spawned.sessionId);
      expect(steered[0]?.message).toBe("Add extra detail");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("creates an isolated git worktree for a subagent and cleans it up cleanly", async () => {
    const dir = await makeTempDir();
    const repoDir = join(dir, "repo");
    const stateDir = join(dir, "state");
    try {
      await execFileAsync("git", ["init", repoDir]);
      await execFileAsync("git", ["-C", repoDir, "config", "user.email", "test@example.com"]);
      await execFileAsync("git", ["-C", repoDir, "config", "user.name", "Test"]);
      await writeFile(join(repoDir, "README.md"), "# test\n");
      await execFileAsync("git", ["-C", repoDir, "add", "."]);
      await execFileAsync("git", ["-C", repoDir, "commit", "-m", "init"]);

      const mockScript = join(dir, "pwd-agent.mjs");
      await writeFile(mockScript, "process.stdout.write(process.cwd());");

      const manager = createSubagentManager({
        stateDir,
        spawnCommand: process.execPath,
        spawnBaseArgs: [mockScript],
      });

      const spawned = await manager.spawn({
        prompt: "Edit in isolation",
        cwd: repoDir,
        worktree: true,
      });

      expect(spawned.worktree).toBeDefined();
      expect(spawned.worktree?.branch).toContain("cliai/subagent-");

      const finished = await manager.wait(spawned.id, { timeoutMs: 5000 });
      expect(finished.status).toBe("completed");
      expect(finished.resultText).toContain(spawned.id);

      await manager.cleanup(spawned.id);
      await expect(stat(spawned.worktree!.path)).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("registers subagent tools and {{subagents}} prompt variable via plugish", async () => {
    const dir = await makeTempDir();
    const stateDir = join(dir, "state");
    try {
      const mockScript = join(dir, "ok.mjs");
      await writeFile(mockScript, "process.stdout.write('done-from-plugin');");

      const manager = createSubagentManager({
        stateDir,
        spawnCommand: process.execPath,
        spawnBaseArgs: [mockScript],
      });

      const kernel = createCliaiKernel({ cwd: dir });
      kernel.register(createSubagentsPlugin(manager));
      await kernel.start();

      const spawnTool = kernel.registry.getTool("subagent_spawn");
      const waitTool = kernel.registry.getTool("subagent_wait");
      const statusTool = kernel.registry.getTool("subagent_status");
      expect(spawnTool).toBeDefined();
      expect(waitTool).toBeDefined();
      expect(statusTool).toBeDefined();

      const spawnOut = JSON.parse(
        await spawnTool!.execute({ prompt: "Check status", role: "Checker" }, { cwd: dir }),
      ) as { id: string };

      const waitOut = JSON.parse(
        await waitTool!.execute({ id: spawnOut.id }, { cwd: dir }),
      ) as { status: string; resultText: string };
      expect(waitOut.status).toBe("completed");
      expect(waitOut.resultText).toBe("done-from-plugin");

      const promptText = await kernel.registry.listPromptVariables().subagents?.({ cwd: dir });
      expect(promptText).toContain("subagent_spawn");
      expect(promptText).toContain("worktree");
      expect(generateSubagentsPrompt()).toContain("subagent_wait");

      await kernel.stop();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
