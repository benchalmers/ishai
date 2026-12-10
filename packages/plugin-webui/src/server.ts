import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { QuestionAnswer, QuestionPrompt } from "@cliai/core";
import {
  enqueueSteer,
  getSessionMeta,
  listNodes,
  listSessions,
  setPendingQuestion,
  type SessionStore,
} from "@cliai/session";
import { WEBUI_MESSAGES } from "./messages.js";

export interface WebUiServerOptions {
  readonly host?: string;
  readonly port?: number;
  readonly sessionStore: SessionStore;
}

export interface WebUiServer {
  readonly url: string;
  readonly port: number;
  readonly askQuestion: (prompt: QuestionPrompt) => Promise<QuestionAnswer>;
  readonly close: () => Promise<void>;
}

interface PendingEntry {
  readonly id: string;
  readonly prompt: QuestionPrompt;
  readonly resolve: (answer: QuestionAnswer) => void;
}

const readJsonBody = async (req: IncomingMessage): Promise<unknown> => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer));
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  return raw ? JSON.parse(raw) : {};
};

const sendJson = (res: ServerResponse, status: number, data: unknown): void => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
};

const renderHtml = (): string => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${WEBUI_MESSAGES.title}</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 820px; margin: 2rem auto; padding: 0 1rem; background: #0f1115; color: #e6edf3; }
    .card { border: 1px solid #30363d; border-radius: 8px; padding: 1rem; margin-bottom: 1rem; background: #161b22; }
    button { margin: 0.25rem 0.5rem 0.25rem 0; padding: 0.5rem 0.9rem; border-radius: 6px; border: 1px solid #388bfd; background: #1f6feb; color: #fff; cursor: pointer; }
    button.secondary { background: #21262d; border-color: #30363d; }
  </style>
</head>
<body>
  <h1>${WEBUI_MESSAGES.title}</h1>
  <p>${WEBUI_MESSAGES.subtitle}</p>
  <h2>${WEBUI_MESSAGES.questionsHeading}</h2>
  <div id="questions">${WEBUI_MESSAGES.noPendingQuestions}</div>
  <h2>${WEBUI_MESSAGES.sessionsHeading}</h2>
  <div id="sessions"></div>
  <script>
    async function refresh() {
      const qRes = await fetch('/api/questions/pending');
      const { questions } = await qRes.json();
      const qEl = document.getElementById('questions');
      if (!questions.length) { qEl.textContent = ${JSON.stringify(WEBUI_MESSAGES.noPendingQuestions)}; }
      else {
        qEl.innerHTML = '';
        questions.forEach((q) => {
          const card = document.createElement('div');
          card.className = 'card';
          const title = document.createElement('p');
          title.textContent = q.question;
          card.appendChild(title);
          q.options.forEach((opt) => {
            const btn = document.createElement('button');
            btn.textContent = opt;
            btn.onclick = () => fetch('/api/questions/' + q.id + '/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ choice: opt, letAgentDecide: false }) }).then(refresh);
            card.appendChild(btn);
          });
          const decide = document.createElement('button');
          decide.className = 'secondary';
          decide.textContent = ${JSON.stringify(WEBUI_MESSAGES.letAgentDecideButton)};
          decide.onclick = () => fetch('/api/questions/' + q.id + '/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ choice: null, letAgentDecide: true }) }).then(refresh);
          card.appendChild(decide);
          qEl.appendChild(card);
        });
      }
      const sRes = await fetch('/api/sessions');
      const { sessions } = await sRes.json();
      document.getElementById('sessions').innerHTML = sessions.map((id) => '<div class="card">' + id + '</div>').join('');
    }
    refresh();
    setInterval(refresh, 2000);
  </script>
</body>
</html>`;

export const startWebUiServer = async (
  options: WebUiServerOptions,
): Promise<WebUiServer> => {
  const host = options.host ?? "127.0.0.1";
  const envPort = process.env.PORT ? Number.parseInt(process.env.PORT, 10) : undefined;
  const requestedPort = options.port ?? envPort ?? 4173;

  const pending = new Map<string, PendingEntry>();

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", `http://${host}`);
      const method = req.method ?? "GET";

      if (method === "GET" && url.pathname === "/") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(renderHtml());
        return;
      }

      if (method === "GET" && url.pathname === "/api/sessions") {
        const sessions = await listSessions(options.sessionStore);
        sendJson(res, 200, { sessions });
        return;
      }

      if (method === "GET" && url.pathname.startsWith("/api/sessions/")) {
        const sessionId = decodeURIComponent(url.pathname.slice("/api/sessions/".length));
        const meta = await getSessionMeta(options.sessionStore, sessionId);
        if (!meta) {
          sendJson(res, 404, { error: WEBUI_MESSAGES.notFound });
          return;
        }
        const nodes = await listNodes(options.sessionStore, sessionId);
        sendJson(res, 200, { meta, nodes });
        return;
      }

      if (method === "GET" && url.pathname === "/api/questions/pending") {
        const liveQuestions = Array.from(pending.values()).map((entry) => ({
          id: entry.id,
          question: entry.prompt.question,
          options: entry.prompt.options,
          source: "live" as const,
        }));

        const sessionIds = await listSessions(options.sessionStore);
        const diskMetas = await Promise.all(
          sessionIds.map((id) => getSessionMeta(options.sessionStore, id)),
        );
        const diskQuestions = diskMetas
          .filter((m): m is NonNullable<typeof m> => Boolean(m?.pendingQuestion))
          .map((m) => ({
            id: m.pendingQuestion!.id,
            sessionId: m.sessionId,
            question: m.pendingQuestion!.question,
            options: m.pendingQuestion!.options,
            source: "disk" as const,
          }));

        sendJson(res, 200, { questions: [...liveQuestions, ...diskQuestions] });
        return;
      }

      const answerMatch = /^\/api\/questions\/([^/]+)\/answer$/.exec(url.pathname);
      if (method === "POST" && answerMatch) {
        const qId = decodeURIComponent(answerMatch[1] ?? "");
        const body = (await readJsonBody(req)) as Partial<QuestionAnswer>;
        const answer: QuestionAnswer = {
          choice: body.choice ?? null,
          letAgentDecide: Boolean(body.letAgentDecide),
          ...(body.customText ? { customText: body.customText } : {}),
        };

        const entry = pending.get(qId);
        if (entry) {
          pending.delete(qId);
          entry.resolve(answer);
          sendJson(res, 200, { ok: true, source: "live" });
          return;
        }

        // Fallback: check disk-persisted pending questions across sessions
        const sessionIds = await listSessions(options.sessionStore);
        const diskMetas = await Promise.all(
          sessionIds.map((id) => getSessionMeta(options.sessionStore, id)),
        );
        const matched = diskMetas.find((m) => m?.pendingQuestion?.id === qId);
        if (!matched?.pendingQuestion) {
          sendJson(res, 404, { error: WEBUI_MESSAGES.questionNotFound });
          return;
        }

        await setPendingQuestion(options.sessionStore, matched.sessionId, null);
        await enqueueSteer(
          options.sessionStore,
          matched.sessionId,
          `Answer to "${matched.pendingQuestion.question}": ${JSON.stringify(answer)}`,
        );
        sendJson(res, 200, { ok: true, source: "disk", sessionId: matched.sessionId });
        return;
      }

      sendJson(res, 404, { error: WEBUI_MESSAGES.notFound });
    })();
  });

  await new Promise<void>((resolve) => server.listen(requestedPort, host, resolve));
  const address = server.address() as AddressInfo;

  return {
    url: `http://${host}:${address.port}`,
    port: address.port,
    askQuestion: (prompt) =>
      new Promise<QuestionAnswer>((resolve) => {
        const id = prompt.id ?? randomBytes(4).toString("hex");
        pending.set(id, { id, prompt, resolve });
      }),
    close: () =>
      new Promise<void>((resolve) => {
        pending.forEach((entry) =>
          entry.resolve({ choice: null, letAgentDecide: true }),
        );
        pending.clear();
        server.close(() => resolve());
      }),
  };
};
