import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { extname, join, resolve } from "node:path";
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

export const generateSkillsPrompt = (
  skills: readonly SkillEntry[],
  filter: {
    readonly enabled?: readonly string[];
    readonly disabled?: readonly string[];
  } = {},
): string => {
  const active = filterActiveSkills(skills, filter);
  if (active.length === 0) return "";

  const sections = active.map((skill) => {
    const header = skill.description
      ? `### Skill: ${skill.name}\n${skill.description}`
      : `### Skill: ${skill.name}`;
    return `${header}\n\n${skill.body}`;
  });

  return `## Available Skills\n\n${sections.join("\n\n---\n\n")}`;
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
