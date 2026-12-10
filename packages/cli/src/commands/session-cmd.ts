import type { Command } from "commander";
import { createConfigArea } from "@ishai/config";
import {
  createSessionStore,
  enqueueSteer,
  getLastSession,
  getSessionMeta,
  setPendingQuestion,
} from "@ishai/session";
import { formatStreamChunk, parseQuestionChoice } from "@ishai/ui";
import { readStreamToString } from "../io.js";
import { CLI_MESSAGES } from "../messages.js";
import type { CliRuntimeDeps, GlobalCliOptions } from "../types.js";

export const registerSessionCommands = (
  program: Command,
  deps: CliRuntimeDeps,
  getGlobals: () => GlobalCliOptions,
): void => {
  const openArea = () =>
    createConfigArea({
      configDir: getGlobals().config,
      homeDir: deps.homeDir,
      env: deps.env,
    });

  program
    .command("steer [message]")
    .description(CLI_MESSAGES.steerDesc)
    .option("--session <id>", "Target session ID (defaults to last used)")
    .option("--abort", "Abort any in-flight LLM stream immediately")
    .action(
      async (
        messageArg: string | undefined,
        opts: { readonly session?: string; readonly abort?: boolean },
      ) => {
        const area = await openArea();
        const store = createSessionStore(area.stateDir);
        const sessionId = opts.session ?? (await getLastSession(store))?.sessionId;
        if (!sessionId) {
          throw new Error(CLI_MESSAGES.noSessionFound);
        }

        const message = messageArg ?? (await readStreamToString(deps.stdin)).trim();
        const entry = await enqueueSteer(store, sessionId, message, {
          abort: opts.abort ?? false,
        });

        if (getGlobals().json) {
          deps.stdout.write(`${JSON.stringify({ sessionId, ...entry }, null, 2)}\n`);
        } else if (!getGlobals().quiet) {
          deps.stderr.write(`[steer] queued for session=${sessionId} id=${entry.id}\n`);
        }
      },
    );

  program
    .command("format")
    .description(CLI_MESSAGES.formatDesc)
    .option("--no-color", "Disable ANSI color output")
    .action(async (opts: { readonly color?: boolean }) => {
      const color = opts.color ?? deps.isTTY;
      for await (const chunk of deps.stdin) {
        const text = typeof chunk === "string" ? chunk : (chunk as Buffer).toString("utf8");
        deps.stdout.write(formatStreamChunk(text, { color }));
      }
    });

  program
    .command("answer [choice]")
    .description(CLI_MESSAGES.answerDesc)
    .option("--session <id>", "Target session ID (defaults to last used)")
    .option("--decide", "Tell the agent to make its own best decision")
    .action(
      async (
        choiceArg: string | undefined,
        opts: { readonly session?: string; readonly decide?: boolean },
      ) => {
        const area = await openArea();
        const store = createSessionStore(area.stateDir);
        const sessionId = opts.session ?? (await getLastSession(store))?.sessionId;
        if (!sessionId) {
          throw new Error(CLI_MESSAGES.noSessionFound);
        }

        const meta = await getSessionMeta(store, sessionId);
        if (!meta?.pendingQuestion) {
          throw new Error(CLI_MESSAGES.noPendingQuestion);
        }

        const answer = opts.decide
          ? { choice: null, letAgentDecide: true }
          : parseQuestionChoice(meta.pendingQuestion, choiceArg ?? "");

        await setPendingQuestion(store, sessionId, null);
        await enqueueSteer(
          store,
          sessionId,
          `Answer to "${meta.pendingQuestion.question}": ${JSON.stringify(answer)}`,
        );

        if (getGlobals().json) {
          deps.stdout.write(`${JSON.stringify({ sessionId, answer }, null, 2)}\n`);
        }
      },
    );
};
