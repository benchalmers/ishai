import { platform } from "node:os";

export const renderSystemPrompt = (
  template: string,
  variables: Readonly<Record<string, string>>,
): string => {
  const rendered = template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, key: string) =>
    variables[key] ?? "",
  );
  return rendered.replace(/\n{3,}/g, "\n\n").trim();
};

export interface EnvSummaryOptions {
  readonly osPlatform?: string;
  readonly shell?: string;
}

const describeEnvShell = (osPlatform: string, shell?: string): string => {
  if (shell) return shell;
  if (osPlatform === "win32") {
    return "cmd.exe (Windows CMD — use &&, dir, 2>nul; avoid POSIX syntax like ';', '2>/dev/null', heredocs, 'ls', or '/c/...' paths)";
  }
  return "/bin/sh";
};

export const buildEnvSummary = (
  cwd: string,
  options: EnvSummaryOptions = {},
): string => {
  const osPlatform = options.osPlatform ?? platform();
  return [
    "## Environment",
    `- OS: ${osPlatform}`,
    `- Shell: ${describeEnvShell(osPlatform, options.shell)}`,
    `- Working directory: ${cwd} (shell commands already execute in this directory; no need to prefix commands with cd)`,
    `- Date: ${new Date().toISOString().slice(0, 10)}`,
  ].join("\n");
};
