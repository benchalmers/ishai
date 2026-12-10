import type { Command } from "commander";
import {
  createConfigArea,
  loadConfig,
  loadSecrets,
  resolveSecret,
} from "@cliai/config";
import {
  createProviderRegistry,
  resolveProviderAndModel,
  streamCatCompletion,
} from "@cliai/providers";
import {
  compactSession,
  createSessionStore,
  deleteSession,
  exportSessionMarkdown,
  formatSessionTree,
  getLastSession,
  getSessionMeta,
  listNodes,
  listSessions,
} from "@cliai/session";
import { CLI_MESSAGES } from "../messages.js";
import type { CliRuntimeDeps, GlobalCliOptions } from "../types.js";

const COMPACT_SYSTEM_PROMPT =
  "Summarize the conversation history concisely into key facts, decisions, file paths, and open tasks so the agent can continue seamlessly.";

export const registerSessionManagementCommands = (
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

  const resolveSessionId = async (
    store: ReturnType<typeof createSessionStore>,
    explicitId?: string,
  ): Promise<string> => {
    const id = explicitId ?? (await getLastSession(store))?.sessionId;
    if (!id) throw new Error(CLI_MESSAGES.noSessionFound);
    return id;
  };

  const sessionCmd = program
    .command("session")
    .description("Inspect, visualize, export, and delete durable sessions");

  sessionCmd
    .command("list")
    .description("List all stored sessions")
    .option("--json", "Emit JSON output")
    .action(async (opts: { readonly json?: boolean }) => {
      const area = await openArea();
      const store = createSessionStore(area.stateDir);
      const ids = await listSessions(store);
      const last = await getLastSession(store);
      const metas = await Promise.all(ids.map((id) => getSessionMeta(store, id)));
      const valid = metas.filter((m): m is NonNullable<typeof m> => m !== null);

      if (opts.json || getGlobals().json) {
        deps.stdout.write(
          `${JSON.stringify({ lastSessionId: last?.sessionId ?? null, sessions: valid }, null, 2)}\n`,
        );
        return;
      }

      const lines = valid.map((m) => {
        const mark = last?.sessionId === m.sessionId ? "* " : "  ";
        return `${mark}${m.sessionId} head=${m.headSubId ?? "none"} updated=${m.updatedAt}`;
      });
      deps.stdout.write(`${lines.join("\n")}\n`);
    });

  sessionCmd
    .command("show [id]")
    .description("Show session metadata, turns, and token usage")
    .option("--json", "Emit JSON output")
    .action(async (idArg: string | undefined, opts: { readonly json?: boolean }) => {
      const area = await openArea();
      const store = createSessionStore(area.stateDir);
      const sessionId = await resolveSessionId(store, idArg);
      const meta = await getSessionMeta(store, sessionId);
      if (!meta) throw new Error(CLI_MESSAGES.noSessionFound);
      const nodes = await listNodes(store, sessionId);

      const totals = nodes.reduce(
        (acc, n) => ({
          promptTokens: acc.promptTokens + (n.usage?.promptTokens ?? 0),
          completionTokens: acc.completionTokens + (n.usage?.completionTokens ?? 0),
          totalTokens: acc.totalTokens + (n.usage?.totalTokens ?? 0),
        }),
        { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      );

      if (opts.json || getGlobals().json) {
        deps.stdout.write(`${JSON.stringify({ meta, usage: totals, nodes }, null, 2)}\n`);
        return;
      }

      deps.stdout.write(
        [
          `Session: ${meta.sessionId}`,
          `Head: ${meta.headSubId ?? "none"}`,
          `Turns: ${nodes.length}`,
          `Tokens: ${totals.totalTokens} (prompt=${totals.promptTokens}, completion=${totals.completionTokens})`,
        ].join("\n") + "\n",
      );
    });

  sessionCmd
    .command("tree [id]")
    .description("Render the subid branch tree for a session")
    .action(async (idArg: string | undefined) => {
      const area = await openArea();
      const store = createSessionStore(area.stateDir);
      const sessionId = await resolveSessionId(store, idArg);
      const meta = await getSessionMeta(store, sessionId);
      const nodes = await listNodes(store, sessionId);
      deps.stdout.write(`${formatSessionTree(nodes, meta?.headSubId)}\n`);
    });

  sessionCmd
    .command("export [id]")
    .description("Export a session transcript as Markdown")
    .action(async (idArg: string | undefined) => {
      const area = await openArea();
      const store = createSessionStore(area.stateDir);
      const sessionId = await resolveSessionId(store, idArg);
      const meta = await getSessionMeta(store, sessionId);
      if (!meta) throw new Error(CLI_MESSAGES.noSessionFound);
      const nodes = await listNodes(store, sessionId);
      deps.stdout.write(exportSessionMarkdown(meta, nodes));
    });

  sessionCmd
    .command("delete <id>")
    .description("Delete a stored session and its logs")
    .action(async (id: string) => {
      const area = await openArea();
      const store = createSessionStore(area.stateDir);
      await deleteSession(store, id);
    });

  program
    .command("compact")
    .description("Summarize older turns in a session into a compaction checkpoint node")
    .option("--session <id>", "Target session ID (defaults to last used)")
    .option("--from <subid>", "Compact up to a specific subid")
    .option("--provider <provider>", "Provider override")
    .option("--model <model>", "Model override")
    .option("--json", "Emit JSON output")
    .action(
      async (opts: {
        readonly session?: string;
        readonly from?: string;
        readonly provider?: string;
        readonly model?: string;
        readonly json?: boolean;
      }) => {
        const globals = getGlobals();
        const area = await openArea();
        const config = await loadConfig(area);
        const secrets = await loadSecrets(area);
        const store = createSessionStore(area.stateDir);
        const sessionId = await resolveSessionId(store, opts.session);

        const selection = resolveProviderAndModel(config, {
          provider: opts.provider ?? globals.provider,
          model: opts.model ?? globals.model,
        });
        const apiKey = resolveSecret(selection.providerConfig.apiKey, {
          env: deps.env,
          secrets,
        });
        const registry = createProviderRegistry();
        const model = registry.createModel(selection.providerConfig, selection.modelId, apiKey);
        const runner = deps.streamCat ?? streamCatCompletion;

        const node = await compactSession(
          store,
          sessionId,
          async (history) => {
            const transcript = history
              .map((m) => `${m.role.toUpperCase()}: ${m.content}`)
              .join("\n\n");
            return runner({
              model,
              system: COMPACT_SYSTEM_PROMPT,
              prompt: transcript || "Empty session.",
              onTextDelta: () => undefined,
            });
          },
          opts.from,
        );

        if (opts.json || globals.json) {
          deps.stdout.write(`${JSON.stringify({ sessionId, subId: node.subId, summary: node.assistantText }, null, 2)}\n`);
        } else {
          deps.stdout.write(`${node.assistantText}\n`);
        }
      },
    );
};
