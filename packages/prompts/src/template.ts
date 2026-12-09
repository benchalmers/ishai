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

export const buildEnvSummary = (cwd: string): string =>
  [
    "## Environment",
    `- OS: ${platform()}`,
    `- Working directory: ${cwd}`,
    `- Date: ${new Date().toISOString().slice(0, 10)}`,
  ].join("\n");
