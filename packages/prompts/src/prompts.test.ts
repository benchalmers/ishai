import { describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildEnvSummary,
  discoverAgentsMd,
  discoverSkills,
  generateSkillsPrompt,
  renderSystemPrompt,
  runSkillScript,
} from "./index.js";

const makeTempDir = async (): Promise<string> =>
  mkdtemp(join(tmpdir(), "ishai-prompts-test-"));

describe("@ishai/prompts", () => {
  it("discovers hierarchical AGENTS.md files from home and parent directories down to cwd", async () => {
    const dir = await makeTempDir();
    try {
      const home = join(dir, "home");
      const repo = join(dir, "repo");
      const sub = join(repo, "packages", "app");
      await mkdir(join(home, ".agents"), { recursive: true });
      await mkdir(sub, { recursive: true });

      await writeFile(join(home, ".agents", "AGENTS.md"), "GLOBAL RULES");
      await writeFile(join(repo, "AGENTS.md"), "REPO RULES");
      await writeFile(join(sub, "AGENTS.md"), "SUB RULES");

      const found = await discoverAgentsMd({ cwd: sub, homeDir: home, stopDir: repo });
      expect(found.map((f) => f.content)).toEqual([
        "GLOBAL RULES",
        "REPO RULES",
        "SUB RULES",
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("discovers skills, filters enabled/disabled skills, generates prompt fragment, and executes skill scripts", async () => {
    const dir = await makeTempDir();
    try {
      const skillDir = join(dir, ".agents", "skills", "greeter");
      await mkdir(skillDir, { recursive: true });
      await writeFile(
        join(skillDir, "SKILL.md"),
        "---\nname: greeter\ndescription: Greet users warmly\n---\nAlways greet the user.",
      );
      await writeFile(
        join(skillDir, "hello.mjs"),
        "console.log('hello-from-skill:' + (process.argv[2] ?? 'world'));",
      );

      const skills = await discoverSkills({ cwd: dir, homeDir: join(dir, "empty-home") });
      expect(skills).toHaveLength(1);
      expect(skills[0]?.name).toBe("greeter");
      expect(skills[0]?.description).toBe("Greet users warmly");

      const prompt = generateSkillsPrompt(skills, { disabled: [] });
      expect(prompt).toContain("greeter");
      expect(prompt).toContain("Always greet the user.");

      const filteredPrompt = generateSkillsPrompt(skills, { disabled: ["greeter"] });
      expect(filteredPrompt).not.toContain("Always greet the user.");

      const execResult = await runSkillScript(skills[0]!, "hello.mjs", ["Ben"]);
      expect(execResult.exitCode).toBe(0);
      expect(execResult.stdout.trim()).toBe("hello-from-skill:Ben");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("renders composable system prompt templates with placeholders and supports raw bypass", () => {
    const rendered = renderSystemPrompt(
      "Base\n\n{{agents_md}}\n\n{{skills}}\n\n{{env}}",
      {
        agents_md: "USE FUNCTIONAL TS",
        skills: "SKILL: greeter",
        env: "os=test",
      },
    );

    expect(rendered).toContain("USE FUNCTIONAL TS");
    expect(rendered).toContain("SKILL: greeter");
    expect(rendered).toContain("os=test");

    const envWin = buildEnvSummary("C:\\repo", { osPlatform: "win32" });
    expect(envWin).toContain("cmd.exe");
    expect(envWin).toContain("C:\\repo");

    const envCustom = buildEnvSummary("/repo", { osPlatform: "linux", shell: "/bin/bash" });
    expect(envCustom).toContain("/bin/bash");
  });
});
