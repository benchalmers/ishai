import { randomBytes } from "node:crypto";
import { access, appendFile, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { SteeringEntry } from "@ishai/core";
import { getSessionDir } from "./store.js";
import type { SessionStore } from "./types.js";

const SteeringEntrySchema = z.object({
  id: z.string(),
  message: z.string(),
  abort: z.boolean().default(false),
  timestamp: z.string(),
});

const getSteerPath = (store: SessionStore, sessionId: string): string =>
  join(getSessionDir(store, sessionId), "steer.jsonl");

const getCursorPath = (store: SessionStore, sessionId: string): string =>
  join(getSessionDir(store, sessionId), "steer.cursor");

const getAbortPath = (store: SessionStore, sessionId: string): string =>
  join(getSessionDir(store, sessionId), "abort.signal");

export const enqueueSteer = async (
  store: SessionStore,
  sessionId: string,
  message: string,
  options: { readonly abort?: boolean } = {},
): Promise<SteeringEntry> => {
  const dir = getSessionDir(store, sessionId);
  await mkdir(dir, { recursive: true });

  const entry: SteeringEntry = {
    id: randomBytes(4).toString("hex"),
    message,
    abort: options.abort ?? false,
    timestamp: new Date().toISOString(),
  };

  await appendFile(getSteerPath(store, sessionId), `${JSON.stringify(entry)}\n`, "utf8");

  if (entry.abort) {
    await writeFile(getAbortPath(store, sessionId), `${entry.timestamp}\n`, "utf8");
  }

  return entry;
};

const readCursor = async (store: SessionStore, sessionId: string): Promise<number> => {
  try {
    const raw = await readFile(getCursorPath(store, sessionId), "utf8");
    const parsed = Number.parseInt(raw.trim(), 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return 0;
    throw error;
  }
};

export const consumeSteering = async (
  store: SessionStore,
  sessionId: string,
): Promise<readonly SteeringEntry[]> => {
  let raw: string;
  try {
    raw = await readFile(getSteerPath(store, sessionId), "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return [];
    throw error;
  }

  const lines = raw
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const cursor = await readCursor(store, sessionId);
  if (cursor >= lines.length) return [];

  const unread = lines
    .slice(cursor)
    .map((line) => SteeringEntrySchema.parse(JSON.parse(line)));

  await writeFile(getCursorPath(store, sessionId), `${lines.length}\n`, "utf8");
  return unread;
};

export const hasAbortSignal = async (
  store: SessionStore,
  sessionId: string,
): Promise<boolean> => {
  try {
    await access(getAbortPath(store, sessionId));
    return true;
  } catch {
    return false;
  }
};

export const clearAbortSignal = async (
  store: SessionStore,
  sessionId: string,
): Promise<void> => {
  try {
    await unlink(getAbortPath(store, sessionId));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") throw error;
  }
};
