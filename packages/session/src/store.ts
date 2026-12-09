import { randomBytes } from "node:crypto";
import { appendFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ChatMessage, ToolCallRecord, ToolResultRecord } from "@cliai/core";
import {
  LastSessionPointerSchema,
  SessionMetaSchema,
  SessionNodeSchema,
  type LastSessionPointer,
  type PendingQuestion,
  type SessionMeta,
  type SessionNode,
  type SessionStore,
} from "./types.js";

const shortId = (): string => randomBytes(4).toString("hex");

export const createSessionStore = (stateDir: string): SessionStore => ({
  stateDir,
});

export const getSessionDir = (store: SessionStore, sessionId: string): string =>
  join(store.stateDir, "sessions", sessionId);

const getMetaPath = (store: SessionStore, sessionId: string): string =>
  join(getSessionDir(store, sessionId), "meta.json");

const getNodesPath = (store: SessionStore, sessionId: string): string =>
  join(getSessionDir(store, sessionId), "nodes.jsonl");

const getLastSessionPath = (store: SessionStore): string =>
  join(store.stateDir, "last-session.json");

const writeJson = async (filePath: string, data: unknown): Promise<void> => {
  await writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
};

const updateLastSession = async (
  store: SessionStore,
  sessionId: string,
  subId: string | null,
): Promise<void> => {
  await mkdir(store.stateDir, { recursive: true });
  const pointer: LastSessionPointer = {
    sessionId,
    subId,
    updatedAt: new Date().toISOString(),
  };
  await writeJson(getLastSessionPath(store), pointer);
};

export const getLastSession = async (
  store: SessionStore,
): Promise<LastSessionPointer | null> => {
  try {
    const raw = await readFile(getLastSessionPath(store), "utf8");
    return LastSessionPointerSchema.parse(JSON.parse(raw));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return null;
    throw error;
  }
};

export const createSession = async (
  store: SessionStore,
  explicitId?: string,
): Promise<SessionMeta> => {
  const sessionId = explicitId ?? shortId();
  const now = new Date().toISOString();
  const dir = getSessionDir(store, sessionId);
  await mkdir(dir, { recursive: true });

  const meta: SessionMeta = {
    sessionId,
    createdAt: now,
    updatedAt: now,
    headSubId: null,
    enabledSkills: [],
    disabledSkills: [],
    pendingQuestion: null,
  };

  await writeJson(getMetaPath(store, sessionId), meta);
  await updateLastSession(store, sessionId, null);
  return meta;
};

export const getSessionMeta = async (
  store: SessionStore,
  sessionId: string,
): Promise<SessionMeta | null> => {
  try {
    const raw = await readFile(getMetaPath(store, sessionId), "utf8");
    return SessionMetaSchema.parse(JSON.parse(raw));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return null;
    throw error;
  }
};

export const saveSessionMeta = async (
  store: SessionStore,
  meta: SessionMeta,
): Promise<SessionMeta> => {
  const updated: SessionMeta = {
    ...meta,
    updatedAt: new Date().toISOString(),
  };
  await mkdir(getSessionDir(store, meta.sessionId), { recursive: true });
  await writeJson(getMetaPath(store, meta.sessionId), updated);
  return updated;
};

export const appendNode = async (
  store: SessionStore,
  sessionId: string,
  input: {
    readonly parentSubId: string | null;
    readonly userInput: string;
    readonly assistantText: string;
    readonly toolCalls: readonly ToolCallRecord[];
    readonly toolResults: readonly ToolResultRecord[];
  },
): Promise<SessionNode> => {
  const existing = (await getSessionMeta(store, sessionId)) ?? (await createSession(store, sessionId));
  const node: SessionNode = SessionNodeSchema.parse({
    subId: shortId(),
    parentSubId: input.parentSubId,
    userInput: input.userInput,
    assistantText: input.assistantText,
    toolCalls: [...input.toolCalls],
    toolResults: [...input.toolResults],
    timestamp: new Date().toISOString(),
  });

  await appendFile(getNodesPath(store, sessionId), `${JSON.stringify(node)}\n`, "utf8");
  await saveSessionMeta(store, { ...existing, headSubId: node.subId });
  await updateLastSession(store, sessionId, node.subId);
  return node;
};

export const listNodes = async (
  store: SessionStore,
  sessionId: string,
): Promise<readonly SessionNode[]> => {
  try {
    const raw = await readFile(getNodesPath(store, sessionId), "utf8");
    return raw
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => SessionNodeSchema.parse(JSON.parse(line)));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return [];
    throw error;
  }
};

export const getBranchHistory = async (
  store: SessionStore,
  sessionId: string,
  fromSubId?: string | null,
): Promise<readonly SessionNode[]> => {
  const meta = await getSessionMeta(store, sessionId);
  const targetSubId = fromSubId === undefined ? meta?.headSubId ?? null : fromSubId;
  if (!targetSubId) return [];

  const nodes = await listNodes(store, sessionId);
  const byId = new Map(nodes.map((n) => [n.subId, n] as const));

  const walk = (id: string | null, acc: readonly SessionNode[]): readonly SessionNode[] => {
    if (!id) return acc;
    const node = byId.get(id);
    if (!node) return acc;
    return walk(node.parentSubId, [node, ...acc]);
  };

  return walk(targetSubId, []);
};

export const nodesToChatMessages = (
  nodes: readonly SessionNode[],
): readonly ChatMessage[] =>
  nodes.flatMap((node): readonly ChatMessage[] => [
    { role: "user", content: node.userInput },
    { role: "assistant", content: node.assistantText },
  ]);

export const setSessionSkill = async (
  store: SessionStore,
  sessionId: string,
  skillName: string,
  enabled: boolean,
): Promise<SessionMeta> => {
  const existing = (await getSessionMeta(store, sessionId)) ?? (await createSession(store, sessionId));
  const enabledSkills = enabled
    ? Array.from(new Set([...existing.enabledSkills, skillName]))
    : existing.enabledSkills.filter((s) => s !== skillName);
  const disabledSkills = enabled
    ? existing.disabledSkills.filter((s) => s !== skillName)
    : Array.from(new Set([...existing.disabledSkills, skillName]));

  return saveSessionMeta(store, {
    ...existing,
    enabledSkills,
    disabledSkills,
  });
};

export const setPendingQuestion = async (
  store: SessionStore,
  sessionId: string,
  question: PendingQuestion | null,
): Promise<SessionMeta> => {
  const existing = (await getSessionMeta(store, sessionId)) ?? (await createSession(store, sessionId));
  return saveSessionMeta(store, {
    ...existing,
    pendingQuestion: question,
  });
};

export const listSessions = async (store: SessionStore): Promise<readonly string[]> => {
  try {
    const entries = await readdir(join(store.stateDir, "sessions"), {
      withFileTypes: true,
    });
    return entries.filter((e) => e.isDirectory()).map((e) => e.name);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return [];
    throw error;
  }
};
