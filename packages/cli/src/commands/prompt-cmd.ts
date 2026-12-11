import type { Command } from "commander";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createConfigArea, loadConfig, saveConfig } from "@ishai/config";
import {
  buildEnvSummary,
  discoverAgentsMd,
  discoverSkills,
  formatAgentsMd,
  generateSkillsPrompt,
  renderSystemPrompt,
  runSkillScript,
} from "@ishai/prompts";
import {
  createSessionStore,
  getSessionMeta,
  setSessionSkill,
  setSessionSkillOn,
} from "@ishai/session";
import { CLI_MESSAGES } from "../messages.js";
import type { CliRuntimeDeps, GlobalCliOptions } from "../types.js";

export const registerPromptAndSkillCommands = (
  program: Command,
  deps: CliRuntimeDeps,
  getGlobals: () => GlobalCliOptions,
): void => {
  const openArea = () =>
    createConfigArea({
      configDir: getGlobals().config,
      homeDir: deps.homeDir,
      env: deps.env,
    });

  program
    .command("agents-md")
    .description(CLI_MESSAGES.agentsMdDesc)
    .option("--cwd <dir>", "Working directory to discover from")
    .action(async (opts: { readonly cwd?: string }) => {
      const targetCwd = opts.cwd ? resolve(deps.cwd, opts.cwd) : deps.cwd;
      const entries = await discoverAgentsMd({
        cwd: targetCwd,
        homeDir: deps.homeDir,
        stopDir: deps.homeDir ? undefined : undefined,
      });
      deps.stdout.write(`${formatAgentsMd(entries)}\n`);
    });

  const promptCmd = program.command("prompt").description(CLI_MESSAGES.promptDesc);

  promptCmd
    .command("render")
    .description("Render the assembled system prompt")
    .option("--session <id>", "Session ID for skill overrides")
    .option("--template <path>", "Path to custom template file")
    .action(async (opts: { readonly session?: string; readonly template?: string }) => {
      const area = await openArea();
      const config = await loadConfig(area);
      const store = createSessionStore(area.stateDir);
      const sessionMeta = opts.session ? await getSessionMeta(store, opts.session) : null;

      const template = opts.template
        ? await readFile(resolve(deps.cwd, opts.template), "utf8")
        : config.prompts.systemTemplate;

      const agentsEntries = await discoverAgentsMd({ cwd: deps.cwd, homeDir: deps.homeDir });
      const skills = await discoverSkills({ cwd: deps.cwd, homeDir: deps.homeDir });

      const rendered = renderSystemPrompt(template, {
        agents_md: formatAgentsMd(agentsEntries),
        skills: generateSkillsPrompt(skills, {
          enabled: sessionMeta?.enabledSkills ?? config.skills.enabled,
          disabled: sessionMeta?.disabledSkills ?? config.skills.disabled,
          on: [...config.skills.on, ...(sessionMeta?.onSkills ?? [])],
        }),
        env: buildEnvSummary(deps.cwd, { shell: config.tools.shell }),
      });

      deps.stdout.write(`${rendered}\n`);
    });

  const skillsCmd = program.command("skills").description(CLI_MESSAGES.skillsDesc);

  skillsCmd
    .command("list")
    .description("List discovered skills")
    .option("--json", "Emit JSON output")
    .action(async (opts: { readonly json?: boolean }) => {
      const skills = await discoverSkills({ cwd: deps.cwd, homeDir: deps.homeDir });
      if (opts.json || getGlobals().json) {
        deps.stdout.write(
          `${JSON.stringify(
            skills.map((s) => ({ name: s.name, description: s.description, dir: s.dir })),
            null,
            2,
          )}\n`,
        );
        return;
      }
      const lines = skills.map((s) => `${s.name}${s.description ? ` — ${s.description}` : ""}`);
      deps.stdout.write(`${lines.join("\n")}\n`);
    });

  skillsCmd
    .command("generate")
    .description("Generate the system prompt fragment for active skills")
    .option("--session <id>", "Session ID for skill overrides")
    .action(async (opts: { readonly session?: string }) => {
      const area = await openArea();
      const config = await loadConfig(area);
      const store = createSessionStore(area.stateDir);
      const sessionMeta = opts.session ? await getSessionMeta(store, opts.session) : null;
      const skills = await discoverSkills({ cwd: deps.cwd, homeDir: deps.homeDir });

      const out = generateSkillsPrompt(skills, {
        enabled: sessionMeta?.enabledSkills ?? config.skills.enabled,
        disabled: sessionMeta?.disabledSkills ?? config.skills.disabled,
        on: [...config.skills.on, ...(sessionMeta?.onSkills ?? [])],
      });
      deps.stdout.write(`${out}\n`);
    });

  const toggleSkillEnabled = async (
    skillName: string,
    sessionId: string | undefined,
    enabled: boolean,
  ): Promise<void> => {
    const area = await openArea();
    if (sessionId) {
      const store = createSessionStore(area.stateDir);
      await setSessionSkill(store, sessionId, skillName, enabled);
      return;
    }

    const config = await loadConfig(area);
    const enabledList = enabled
      ? Array.from(new Set([...config.skills.enabled, skillName]))
      : config.skills.enabled.filter((s) => s !== skillName);
    const disabledList = enabled
      ? config.skills.disabled.filter((s) => s !== skillName)
      : Array.from(new Set([...config.skills.disabled, skillName]));

    await saveConfig(area, {
      ...config,
      skills: { ...config.skills, enabled: enabledList, disabled: disabledList },
    });
  };

  const toggleSkillOn = async (
    skillName: string,
    sessionId: string | undefined,
    isOn: boolean,
  ): Promise<void> => {
    const area = await openArea();
    if (sessionId) {
      const store = createSessionStore(area.stateDir);
      await setSessionSkillOn(store, sessionId, skillName, isOn);
      return;
    }

    const config = await loadConfig(area);
    const onList = isOn
      ? Array.from(new Set([...config.skills.on, skillName]))
      : config.skills.on.filter((s) => s !== skillName);

    await saveConfig(area, {
      ...config,
      skills: { ...config.skills, on: onList },
    });
  };

  skillsCmd
    .command("enable <skill> [session]")
    .description("Enable a skill (discoverable, header included in prompt) globally or for a session")
    .action(async (skill: string, session?: string) => toggleSkillEnabled(skill, session, true));

  skillsCmd
    .command("disable <skill> [session]")
    .description("Disable a skill (excluded from discovery and prompt) globally or for a session")
    .action(async (skill: string, session?: string) => toggleSkillEnabled(skill, session, false));

  skillsCmd
    .command("on <skill> [session]")
    .description("Turn a skill ON (full SKILL.md + subfolder/script access) globally or for a session")
    .action(async (skill: string, session?: string) => toggleSkillOn(skill, session, true));

  skillsCmd
    .command("off <skill> [session]")
    .description("Turn a skill OFF (back to header-only when enabled) globally or for a session")
    .action(async (skill: string, session?: string) => toggleSkillOn(skill, session, false));

  skillsCmd
    .command("exec <skill> <script> [args...]")
    .description("Execute a script bundled with a skill")
    .action(async (skillName: string, scriptName: string, args: string[] = []) => {
      const skills = await discoverSkills({ cwd: deps.cwd, homeDir: deps.homeDir });
      const skill = skills.find((s) => s.name === skillName);
      if (!skill) {
        throw new Error(CLI_MESSAGES.skillNotFound(skillName));
      }
      const result = await runSkillScript(skill, scriptName, args);
      if (result.stdout) deps.stdout.write(result.stdout);
      if (result.stderr) deps.stderr.write(result.stderr);
      if (result.exitCode !== 0) {
        throw new Error(`Skill script exited with code ${result.exitCode}`);
      }
    });
};
