import { describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCliaiKernel } from "@cliai/core";
import {
  appendNode,
  consumeSteering,
  createSession,
  createSessionStore,
  getSessionMeta,
  setPendingQuestion,
} from "@cliai/session";
import { createWebUiPlugin, startWebUiServer } from "./index.js";

const makeTempDir = async (): Promise<string> =>
  mkdtemp(join(tmpdir(), "cliai-webui-test-"));

describe("@cliai/plugin-webui", () => {
  it("serves session trees and resolves interactive agent questions over HTTP", async () => {
    const dir = await makeTempDir();
    const store = createSessionStore(dir);
    const meta = await createSession(store);
    await appendNode(store, meta.sessionId, {
      parentSubId: null,
      userInput: "Hello webui",
      assistantText: "Hi from session",
      toolCalls: [],
      toolResults: [],
    });

    const server = await startWebUiServer({
      host: "127.0.0.1",
      port: 0,
      sessionStore: store,
    });

    try {
      // HTML page
      const htmlRes = await fetch(server.url);
      expect(htmlRes.status).toBe(200);
      expect(await htmlRes.text()).toContain("cliai Web UI");

      // Sessions list & detail API
      const listRes = await fetch(`${server.url}/api/sessions`);
      const listJson = (await listRes.json()) as { sessions: string[] };
      expect(listJson.sessions).toContain(meta.sessionId);

      const detailRes = await fetch(`${server.url}/api/sessions/${meta.sessionId}`);
      const detailJson = (await detailRes.json()) as { nodes: { userInput: string }[] };
      expect(detailJson.nodes[0]?.userInput).toBe("Hello webui");

      // Pending question -> answered via POST
      const answerPromise = server.askQuestion({
        question: "Pick a deployment target?",
        options: ["innsmouth", "local"],
      });

      const pendingRes = await fetch(`${server.url}/api/questions/pending`);
      const pendingJson = (await pendingRes.json()) as {
        questions: { id: string; question: string }[];
      };
      expect(pendingJson.questions).toHaveLength(1);
      const qId = pendingJson.questions[0]!.id;

      const postRes = await fetch(`${server.url}/api/questions/${qId}/answer`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ choice: "innsmouth", letAgentDecide: false }),
      });
      expect(postRes.status).toBe(200);

      const resolved = await answerPromise;
      expect(resolved).toEqual({ choice: "innsmouth", letAgentDecide: false });

      // Cross-process disk-persisted pending question flow
      await setPendingQuestion(store, meta.sessionId, {
        id: "disk-q-1",
        question: "Approve deploy?",
        options: ["Yes", "No"],
      });
      const diskPending = (await (
        await fetch(`${server.url}/api/questions/pending`)
      ).json()) as { questions: { id: string; source: string; sessionId?: string }[] };
      expect(diskPending.questions).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: "disk-q-1",
            source: "disk",
            sessionId: meta.sessionId,
          }),
        ]),
      );

      const diskAnswerRes = await fetch(`${server.url}/api/questions/disk-q-1/answer`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ choice: null, letAgentDecide: true }),
      });
      expect(diskAnswerRes.status).toBe(200);
      expect((await getSessionMeta(store, meta.sessionId))?.pendingQuestion).toBeNull();
      const steered = await consumeSteering(store, meta.sessionId);
      expect(steered[0]?.message).toContain("Approve deploy?");
      expect(steered[0]?.message).toContain('"letAgentDecide":true');

      // 404 branches
      expect((await fetch(`${server.url}/api/sessions/nonexistent`)).status).toBe(404);
      expect(
        (
          await fetch(`${server.url}/api/questions/missing/answer`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ letAgentDecide: true }),
          })
        ).status,
      ).toBe(404);
      expect((await fetch(`${server.url}/unknown-route`)).status).toBe(404);
    } finally {
      await server.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("registers as a plugish plugin overriding the default question UI", async () => {
    const dir = await makeTempDir();
    const store = createSessionStore(dir);
    const kernel = createCliaiKernel({ cwd: dir });
    kernel.register(
      createWebUiPlugin({
        host: "127.0.0.1",
        port: 0,
        sessionStore: store,
      }),
    );

    await kernel.start();
    try {
      expect(kernel.registry.getQuestionUi()).toBeDefined();
    } finally {
      await kernel.stop();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
