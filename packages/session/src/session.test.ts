import { describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendNode,
  clearAbortSignal,
  clearSessionOnSkills,
  compactSession,
  consumeSteering,
  createSession,
  createSessionStore,
  deleteSession,
  enqueueSteer,
  estimateMessagesChars,
  exportSessionMarkdown,
  formatSessionTree,
  getBranchHistory,
  getLastSession,
  getSessionMeta,
  hasAbortSignal,
  listNodes,
  listSessions,
  nodesToChatMessages,
  setPendingQuestion,
  setSessionMcpOn,
  setSessionSkill,
  setSessionSkillOn,
} from "./index.js";

const makeTempDir = async (): Promise<string> =>
  mkdtemp(join(tmpdir(), "ishai-session-test-"));

describe("@ishai/session", () => {
  it("creates sessions, tracks resume-by-default last session, and builds a branching subid tree", async () => {
    const dir = await makeTempDir();
    try {
      const store = createSessionStore(dir);
      expect(await getLastSession(store)).toBeNull();

      const meta = await createSession(store);
      expect(meta.sessionId).toBeTruthy();

      const node1 = await appendNode(store, meta.sessionId, {
        parentSubId: null,
        userInput: "First message",
        assistantText: "First reply",
        toolCalls: [],
        toolResults: [],
      });

      const node2 = await appendNode(store, meta.sessionId, {
        parentSubId: node1.subId,
        userInput: "Second message",
        assistantText: "Second reply",
        toolCalls: [],
        toolResults: [],
      });

      // Branch from node1 while keeping the same sessionId
      const branchNode = await appendNode(store, meta.sessionId, {
        parentSubId: node1.subId,
        userInput: "Alternative second message",
        assistantText: "Alternative reply",
        toolCalls: [],
        toolResults: [],
      });

      const mainHistory = await getBranchHistory(store, meta.sessionId, node2.subId);
      expect(mainHistory.map((n) => n.userInput)).toEqual([
        "First message",
        "Second message",
      ]);

      const branchHistory = await getBranchHistory(store, meta.sessionId, branchNode.subId);
      expect(branchHistory.map((n) => n.userInput)).toEqual([
        "First message",
        "Alternative second message",
      ]);

      const last = await getLastSession(store);
      expect(last?.sessionId).toBe(meta.sessionId);
      expect(last?.subId).toBe(branchNode.subId);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("enqueues and consumes filesystem steering messages and abort signals", async () => {
    const dir = await makeTempDir();
    try {
      const store = createSessionStore(dir);
      const { sessionId } = await createSession(store);

      expect(await consumeSteering(store, sessionId)).toEqual([]);
      expect(await hasAbortSignal(store, sessionId)).toBe(false);

      await enqueueSteer(store, sessionId, "Focus on tests", { abort: false });
      await enqueueSteer(store, sessionId, "Stop and summarize", { abort: true });

      expect(await hasAbortSignal(store, sessionId)).toBe(true);
      await clearAbortSignal(store, sessionId);
      expect(await hasAbortSignal(store, sessionId)).toBe(false);

      const firstRead = await consumeSteering(store, sessionId);
      expect(firstRead.map((s) => s.message)).toEqual([
        "Focus on tests",
        "Stop and summarize",
      ]);

      // Subsequent read should return empty since cursor advanced
      expect(await consumeSteering(store, sessionId)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("toggles per-session skills and stores pending headless questions", async () => {
    const dir = await makeTempDir();
    try {
      const store = createSessionStore(dir);
      const { sessionId } = await createSession(store);

      await setSessionSkill(store, sessionId, "review", true);
      await setSessionSkill(store, sessionId, "lint", false);
      await setSessionSkillOn(store, sessionId, "review", true);
      await setSessionMcpOn(store, sessionId, "cloudflare", true);

      await setPendingQuestion(store, sessionId, {
        id: "q-1",
        question: "Which target?",
        options: ["A", "B"],
      });

      const meta = await getSessionMeta(store, sessionId);
      expect(meta?.enabledSkills).toContain("review");
      expect(meta?.disabledSkills).toContain("lint");
      expect(meta?.onSkills).toContain("review");
      expect(meta?.onMcpServers).toContain("cloudflare");
      expect(meta?.pendingQuestion?.id).toBe("q-1");

      await setPendingQuestion(store, sessionId, null);
      const cleared = await getSessionMeta(store, sessionId);
      expect(cleared?.pendingQuestion).toBeNull();

      const sessions = await listSessions(store);
      expect(sessions).toContain(sessionId);

      const node = await appendNode(store, sessionId, {
        parentSubId: null,
        userInput: "u",
        assistantText: "a",
        toolCalls: [],
        toolResults: [],
      });
      const msgs = nodesToChatMessages([node]);
      expect(msgs).toHaveLength(2);
      expect(estimateMessagesChars(msgs)).toBe(2);

      // Compaction preserves raw nodes while compacting effective chat history and clearing onSkills
      const summaryNode = await compactSession(
        store,
        sessionId,
        async (history) => `Summary of ${history.length} messages`,
      );
      expect(summaryNode.isCompactionSummary).toBe(true);
      const afterCompactMeta = await getSessionMeta(store, sessionId);
      expect(afterCompactMeta?.onSkills).toEqual([]);
      expect(afterCompactMeta?.onMcpServers).toEqual([]);

      await setSessionSkillOn(store, sessionId, "review", true);
      await clearSessionOnSkills(store, sessionId);
      expect((await getSessionMeta(store, sessionId))?.onSkills).toEqual([]);

      const postCompactNode = await appendNode(store, sessionId, {
        parentSubId: summaryNode.subId,
        userInput: "after compact",
        assistantText: "after reply",
        toolCalls: [],
        toolResults: [],
        usage: { promptTokens: 5, completionTokens: 5, totalTokens: 10 },
      });

      const allRaw = await listNodes(store, sessionId);
      expect(allRaw).toHaveLength(3);
      const effectiveMsgs = nodesToChatMessages(
        await getBranchHistory(store, sessionId, postCompactNode.subId),
      );
      expect(effectiveMsgs.map((m) => m.content)).toEqual([
        "[Context compacted]",
        "Summary of 2 messages",
        "after compact",
        "after reply",
      ]);

      const treeText = formatSessionTree(allRaw, postCompactNode.subId);
      expect(treeText).toContain("[compact]");
      expect(treeText).toContain("*HEAD*");

      const currentMeta = (await getSessionMeta(store, sessionId))!;
      const md = exportSessionMarkdown(currentMeta, allRaw);
      expect(md).toContain(`# ishai Session \`${sessionId}\``);
      expect(md).toContain("after compact");

      await deleteSession(store, sessionId);
      expect(await getSessionMeta(store, sessionId)).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
