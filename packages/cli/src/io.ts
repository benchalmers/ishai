import { access, readFile } from "node:fs/promises";
import { resolve } from "node:path";

export const readStreamToString = async (
  stream: NodeJS.ReadableStream,
): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer));
  }
  return Buffer.concat(chunks).toString("utf8");
};

export const resolveTextInput = async (
  arg: string | undefined,
  cwd: string,
  stdin: NodeJS.ReadableStream,
  options: { readonly allowLiteralString?: boolean } = {},
): Promise<string> => {
  if (arg) {
    const candidatePath = resolve(cwd, arg);
    try {
      await access(candidatePath);
      return await readFile(candidatePath, "utf8");
    } catch {
      if (options.allowLiteralString) return arg;
      throw new Error(`Input file not found: ${arg}`);
    }
  }
  return readStreamToString(stdin);
};

export const parseScalarValue = (raw: string): unknown => {
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (raw === "null") return null;
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  if ((raw.startsWith("{") && raw.endsWith("}")) || (raw.startsWith("[") && raw.endsWith("]"))) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
};
