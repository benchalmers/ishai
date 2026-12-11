import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { extname, join, relative, resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface SkillEntry {
  readonly name: string;
  readonly description: string;
  readonly body: string;
  readonly dir: string;
  readonly filePath: string;
}

const parseFrontmatter = (
  raw: string,
  fallbackName: string,
): { readonly name: string; readonly description: string; readonly body: string } => {
  if (!raw.startsWith("---")) {
    return { name: fallbackName, description: "", body: raw.trim() };
  }

  const endIdx = raw.indexOf("\n---", 3);
  if (endIdx === -1) {
    return { name: fallbackName, description: "", body: raw.trim() };
  }

  const header = raw.slice(3, endIdx).trim();
  const body = raw.slice(endIdx + 4).trim();
  const fields = Object.fromEntries(
    header
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.includes(":"))
      .map((line) => {
        const idx = line.indexOf(":");
        return [line.slice(0, idx).trim(), line.slice(idx + 1).trim()];
      }),
  );

  return {
    name: fields.name || fallbackName,
    description: fields.description || "",
    body,
  };
};

const scanSkillsDir = async (skillsRoot: string): Promise<readonly SkillEntry[]> => {
  try {
    const entries = await readdir(skillsRoot, { withFileTypes: true });
    const dirs = entries.filter((e) => e.isDirectory());

    const loaded = await Promise.all(
      dirs.map(async (entry): Promise<SkillEntry | null> => {
        const dir = join(skillsRoot, entry.name);
        const filePath = join(dir, "SKILL.md");
        try {
          const raw = await readFile(filePath, "utf8");
          const parsed = parseFrontmatter(raw, entry.name);
          return {
            name: parsed.name,
            description: parsed.description,
            body: parsed.body,
            dir,
            filePath,
          };
        } catch {
          return null;
        }
      }),
    );

    return loaded.filter((item): item is SkillEntry => item !== null);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return [];
    throw error;
  }
};

export const discoverSkills = async (options: {
  readonly cwd: string;
  readonly homeDir?: string;
}): Promise<readonly SkillEntry[]> => {
  const home = options.homeDir ?? homedir();
  const roots = [
    join(home, ".agents", "skills"),
    join(resolve(options.cwd), ".agents", "skills"),
  ];

  const all = (await Promise.all(roots.map(scanSkillsDir))).flat();
  const byName = new Map(all.map((skill) => [skill.name, skill] as const));
  return Array.from(byName.values());
};

export const filterActiveSkills = (
  skills: readonly SkillEntry[],
  filter: {
    readonly enabled?: readonly string[];
    readonly disabled?: readonly string[];
  } = {},
): readonly SkillEntry[] => {
  const disabledSet = new Set(filter.disabled ?? []);
  const enabledSet = new Set(filter.enabled ?? []);

  return skills.filter((skill) => {
    if (enabledSet.has(skill.name)) return true;
    if (disabledSet.has(skill.name)) return false;
    return true;
  });
};

export interface SkillsPromptFilter {
  readonly enabled?: readonly string[];
  readonly disabled?: readonly string[];
  readonly on?: readonly string[];
}

export const generateSkillsPrompt = (
  skills: readonly SkillEntry[],
  filter: SkillsPromptFilter = {},
): string => {
  const enabledSkills = filterActiveSkills(skills, filter);
  if (enabledSkills.length === 0) return "";

  const onSet = new Set(filter.on ?? []);
  const headerLines = enabledSkills.map((skill) => {
    const status = onSet.has(skill.name) ? " [on]" : "";
    const desc = skill.description ? `: ${skill.description}` : "";
    return `- **${skill.name}**${status}${desc}`;
  });

  const sections: string[] = [
    [
      "## Available Skills",
      "Skills listed below are enabled (headers only). Call `skill_on` with a skill name to activate it for this session (loading its full SKILL.md instructions and unlocking its subfolders and scripts), or the user may start a prompt with `/<skill-name>`.",
      "",
      ...headerLines,
    ].join("\n"),
  ];

  const onSkills = enabledSkills.filter((skill) => onSet.has(skill.name));
  if (onSkills.length > 0) {
    const activeBlocks = onSkills.map((skill) => {
      const descLine = skill.description ? `\n${skill.description}` : "";
      return [
        `### Active Skill: ${skill.name}${descLine}`,
        `Directory: \`${skill.dir}\` (subfolders are readable and bundled scripts are executable)`,
        "",
        skill.body,
      ].join("\n");
    });
    sections.push(activeBlocks.join("\n\n---\n\n"));
  }

  return sections.join("\n\n");
};

export interface LeadingSkillCommand {
  readonly skill: SkillEntry;
  readonly remainingInput: string;
}

export const parseLeadingSkillCommand = (
  input: string,
  enabledSkills: readonly SkillEntry[],
): LeadingSkillCommand | null => {
  const match = /^\s*\/([a-zA-Z0-9._-]+)(?:\s+([\s\S]*))?$/.exec(input);
  if (!match) return null;
  const skillName = match[1];
  const matched = enabledSkills.find((s) => s.name === skillName);
  if (!matched) return null;
  return {
    skill: matched,
    remainingInput: (match[2] ?? "").trim(),
  };
};

export const listSkillFiles = async (
  skillDir: string,
  maxFiles = 50,
): Promise<readonly string[]> => {
  const walk = async (dir: string): Promise<readonly string[]> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const files = entries
      .filter((e) => e.isFile())
      .map((e) => relative(skillDir, join(dir, e.name)).replace(/\\/g, "/"));
    const subDirs = entries.filter(
      (e) => e.isDirectory() && e.name !== "node_modules" && e.name !== ".git",
    );
    const nested = await Promise.all(subDirs.map((d) => walk(join(dir, d.name))));
    return [...files, ...nested.flat()];
  };
  return (await walk(skillDir)).slice(0, maxFiles);
};

export interface SkillExecResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export const runSkillScript = async (
  skill: SkillEntry,
  scriptName: string,
  args: readonly string[] = [],
): Promise<SkillExecResult> => {
  const scriptPath = resolve(skill.dir, scriptName);
  const ext = extname(scriptPath).toLowerCase();
  const isNodeScript = ext === ".js" || ext === ".mjs" || ext === ".cjs";
  const command = isNodeScript ? process.execPath : scriptPath;
  const cmdArgs = isNodeScript ? [scriptPath, ...args] : [...args];

  try {
    const { stdout, stderr } = await execFileAsync(command, cmdArgs, {
      cwd: skill.dir,
    });
    return { stdout, stderr, exitCode: 0 };
  } catch (error) {
    const err = error as {
      readonly stdout?: string;
      readonly stderr?: string;
      readonly code?: number;
      readonly message?: string;
    };
    return {
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? err.message ?? String(error),
      exitCode: typeof err.code === "number" ? err.code : 1,
    };
  }
};
