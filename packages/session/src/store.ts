import { randomBytes } from "node:crypto";
import { appendFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ChatMessage, TokenUsage, ToolCallRecord, ToolResultRecord } from "@ishai/core";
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
    onSkills: [],
    onMcpServers: [],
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
    readonly usage?: TokenUsage;
    readonly isCompactionSummary?: boolean;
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
    usage: input.usage,
    isCompactionSummary: input.isCompactionSummary,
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
): readonly ChatMessage[] => {
  const lastCompactionIdx = nodes.reduce(
    (found, node, idx) => (node.isCompactionSummary ? idx : found),
    -1,
  );
  const effectiveNodes = lastCompactionIdx >= 0 ? nodes.slice(lastCompactionIdx) : nodes;

  return effectiveNodes.flatMap((node): readonly ChatMessage[] => [
    { role: "user", content: node.userInput },
    { role: "assistant", content: node.assistantText },
  ]);
};

export const estimateMessagesChars = (messages: readonly ChatMessage[]): number =>
  messages.reduce((sum, m) => sum + m.content.length, 0);

export const compactSession = async (
  store: SessionStore,
  sessionId: string,
  summarize: (history: readonly ChatMessage[]) => Promise<string>,
  fromSubId?: string | null,
): Promise<SessionNode> => {
  const meta = await getSessionMeta(store, sessionId);
  const targetSubId = fromSubId === undefined ? meta?.headSubId ?? null : fromSubId;
  const branch = await getBranchHistory(store, sessionId, targetSubId);
  const history = nodesToChatMessages(branch);
  const summary = await summarize(history);

  const summaryNode = await appendNode(store, sessionId, {
    parentSubId: targetSubId,
    userInput: "[Context compacted]",
    assistantText: summary,
    toolCalls: [],
    toolResults: [],
    isCompactionSummary: true,
  });
  await clearSessionOnSkills(store, sessionId);
  await clearSessionOnMcpServers(store, sessionId);
  return summaryNode;
};

export const deleteSession = async (
  store: SessionStore,
  sessionId: string,
): Promise<void> => {
  await rm(getSessionDir(store, sessionId), { recursive: true, force: true });
};

const previewLine = (text: string, maxLen = 60): string => {
  const single = text.replace(/\s+/g, " ").trim();
  return single.length > maxLen ? `${single.slice(0, maxLen - 3)}...` : single;
};

export const formatSessionTree = (
  nodes: readonly SessionNode[],
  headSubId?: string | null,
): string => {
  if (nodes.length === 0) return "(empty session)";

  const childrenByParent = new Map<string | null, readonly SessionNode[]>();
  nodes.forEach((node) => {
    const existing = childrenByParent.get(node.parentSubId) ?? [];
    childrenByParent.set(node.parentSubId, [...existing, node]);
  });

  const renderLevel = (parentId: string | null, prefix: string): readonly string[] => {
    const children = childrenByParent.get(parentId) ?? [];
    return children.flatMap((node, idx) => {
      const isLast = idx === children.length - 1;
      const connector = parentId === null ? "" : isLast ? "└── " : "├── ";
      const headMark = headSubId === node.subId ? " *HEAD*" : "";
      const compactMark = node.isCompactionSummary ? " [compact]" : "";
      const line = `${prefix}${connector}${node.subId}${headMark}${compactMark} (${node.timestamp.slice(0, 19)}) ${previewLine(node.userInput)}`;
      const nextPrefix = parentId === null ? "" : `${prefix}${isLast ? "    " : "│   "}`;
      return [line, ...renderLevel(node.subId, nextPrefix)];
    });
  };

  return renderLevel(null, "").join("\n");
};

export const exportSessionMarkdown = (
  meta: SessionMeta,
  nodes: readonly SessionNode[],
): string => {
  const header = [
    `# ishai Session \`${meta.sessionId}\``,
    "",
    `- Created: ${meta.createdAt}`,
    `- Updated: ${meta.updatedAt}`,
    `- Head: ${meta.headSubId ?? "none"}`,
    "",
  ].join("\n");

  const body = nodes
    .map((node) =>
      [
        `## Turn \`${node.subId}\`${node.isCompactionSummary ? " (Compaction Summary)" : ""}`,
        `> Parent: \`${node.parentSubId ?? "root"}\` | ${node.timestamp}`,
        "",
        "### User",
        node.userInput,
        "",
        "### Assistant",
        node.assistantText,
      ].join("\n"),
    )
    .join("\n\n---\n\n");

  return `${header}\n${body}\n`;
};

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

export const setSessionSkillOn = async (
  store: SessionStore,
  sessionId: string,
  skillName: string,
  isOn: boolean,
): Promise<SessionMeta> => {
  const existing = (await getSessionMeta(store, sessionId)) ?? (await createSession(store, sessionId));
  const onSkills = isOn
    ? Array.from(new Set([...existing.onSkills, skillName]))
    : existing.onSkills.filter((s) => s !== skillName);

  return saveSessionMeta(store, {
    ...existing,
    onSkills,
  });
};

export const clearSessionOnSkills = async (
  store: SessionStore,
  sessionId: string,
): Promise<SessionMeta> => {
  const existing = (await getSessionMeta(store, sessionId)) ?? (await createSession(store, sessionId));
  return saveSessionMeta(store, {
    ...existing,
    onSkills: [],
  });
};

export const setSessionMcpOn = async (
  store: SessionStore,
  sessionId: string,
  serverName: string,
  isOn: boolean,
): Promise<SessionMeta> => {
  const existing = (await getSessionMeta(store, sessionId)) ?? (await createSession(store, sessionId));
  const onMcpServers = isOn
    ? Array.from(new Set([...existing.onMcpServers, serverName]))
    : existing.onMcpServers.filter((s) => s !== serverName);

  return saveSessionMeta(store, {
    ...existing,
    onMcpServers,
  });
};

export const clearSessionOnMcpServers = async (
  store: SessionStore,
  sessionId: string,
): Promise<SessionMeta> => {
  const existing = (await getSessionMeta(store, sessionId)) ?? (await createSession(store, sessionId));
  return saveSessionMeta(store, {
    ...existing,
    onMcpServers: [],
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
