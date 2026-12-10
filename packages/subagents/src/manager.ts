import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createSession, createSessionStore, enqueueSteer } from "@cliai/session";
import { SUBAGENT_MESSAGES } from "./messages.js";
import { SubagentRecordSchema, type SubagentRecord } from "./types.js";
import { createGitWorktree, removeGitWorktree } from "./worktree.js";

export interface SubagentManagerOptions {
  readonly stateDir: string;
  readonly configDir?: string;
  readonly spawnCommand?: string;
  readonly spawnBaseArgs?: readonly string[];
  readonly inheritedAgentArgs?: readonly string[];
}

export interface SpawnSubagentParams {
  readonly prompt: string;
  readonly role?: string;
  readonly cwd: string;
  readonly parentSessionId?: string | null;
  readonly worktree?: boolean;
  readonly yolo?: boolean;
  readonly auto?: boolean;
}

export interface SubagentManager {
  readonly spawn: (params: SpawnSubagentParams) => Promise<SubagentRecord>;
  readonly getStatus: (id: string) => Promise<SubagentRecord | null>;
  readonly list: () => Promise<readonly SubagentRecord[]>;
  readonly wait: (id: string, options?: { readonly timeoutMs?: number }) => Promise<SubagentRecord>;
  readonly steer: (
    id: string,
    message: string,
    options?: { readonly abort?: boolean },
  ) => Promise<void>;
  readonly cleanup: (id: string) => Promise<SubagentRecord>;
}

const shortId = (): string => randomBytes(4).toString("hex");

export const createSubagentManager = (
  options: SubagentManagerOptions,
): SubagentManager => {
  const rootDir = join(options.stateDir, "subagents");
  const sessionStore = createSessionStore(options.stateDir);

  const getRecordDir = (id: string): string => join(rootDir, id);
  const getMetaPath = (id: string): string => join(getRecordDir(id), "meta.json");

  const saveRecord = async (record: SubagentRecord): Promise<SubagentRecord> => {
    await mkdir(getRecordDir(record.id), { recursive: true });
    const target = getMetaPath(record.id);
    const content = `${JSON.stringify(record, null, 2)}\n`;
    const tmp = `${target}.${shortId()}.tmp`;
    await writeFile(tmp, content, "utf8");
    const tryRename = async (attemptsLeft: number): Promise<void> => {
      try {
        await rename(tmp, target);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if ((code === "EPERM" || code === "EBUSY") && attemptsLeft > 0) {
          await new Promise((r) => setTimeout(r, 15));
          return tryRename(attemptsLeft - 1);
        }
        await writeFile(target, content, "utf8");
      }
    };
    await tryRename(3);
    return record;
  };

  const getStatus = async (id: string): Promise<SubagentRecord | null> => {
    try {
      const raw = await readFile(getMetaPath(id), "utf8");
      return SubagentRecordSchema.parse(JSON.parse(raw));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return null;
      throw error;
    }
  };

  const list = async (): Promise<readonly SubagentRecord[]> => {
    try {
      const entries = await readdir(rootDir, { withFileTypes: true });
      const ids = entries.filter((e) => e.isDirectory()).map((e) => e.name);
      const records = await Promise.all(ids.map((id) => getStatus(id)));
      return records.filter((r): r is SubagentRecord => r !== null);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return [];
      throw error;
    }
  };

  const spawnSubagent = async (params: SpawnSubagentParams): Promise<SubagentRecord> => {
    const id = shortId();
    const recordDir = getRecordDir(id);
    await mkdir(recordDir, { recursive: true });

    const session = await createSession(sessionStore);
    const worktree = params.worktree
      ? await createGitWorktree(params.cwd, options.stateDir, id)
      : undefined;
    const effectiveCwd = worktree?.path ?? params.cwd;

    const stdoutPath = join(recordDir, "stdout.log");
    const stderrPath = join(recordDir, "stderr.log");

    const command = options.spawnCommand ?? process.execPath;
    const baseArgs = options.spawnBaseArgs ?? [
      process.argv[1] ?? "",
      ...(options.configDir ? ["--config", options.configDir] : []),
      "agent",
      "--session",
      session.sessionId,
      "--autonomous",
      ...(params.yolo ? ["--yolo"] : []),
      ...(params.auto ? ["--auto"] : []),
      ...(options.inheritedAgentArgs ?? []),
    ];

    const child = spawn(command, [...baseArgs, params.prompt], {
      cwd: effectiveCwd,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const initial: SubagentRecord = await saveRecord({
      id,
      sessionId: session.sessionId,
      parentSessionId: params.parentSessionId ?? null,
      role: params.role ?? "worker",
      prompt: params.prompt,
      cwd: effectiveCwd,
      status: "running",
      pid: child.pid ?? null,
      exitCode: null,
      stdoutPath,
      stderrPath,
      resultText: null,
      worktree,
      createdAt: new Date().toISOString(),
      finishedAt: null,
    });

    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => outChunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => errChunks.push(chunk));

    child.on("close", (code) => {
      const stdoutText = Buffer.concat(outChunks).toString("utf8");
      const stderrText = Buffer.concat(errChunks).toString("utf8");
      void (async () => {
        await writeFile(stdoutPath, stdoutText, "utf8");
        await writeFile(stderrPath, stderrText, "utf8");
        const latest = (await getStatus(id)) ?? initial;
        if (latest.status === "stopped") return;
        await saveRecord({
          ...latest,
          status: code === 0 ? "completed" : "failed",
          exitCode: code ?? 1,
          resultText: stdoutText.trim() || stderrText.trim(),
          finishedAt: new Date().toISOString(),
        });
      })();
    });

    return initial;
  };

  const wait = async (
    id: string,
    waitOpts: { readonly timeoutMs?: number } = {},
  ): Promise<SubagentRecord> => {
    const timeoutMs = waitOpts.timeoutMs ?? 60_000;
    const deadline = Date.now() + timeoutMs;

    const poll = async (): Promise<SubagentRecord> => {
      const record = await getStatus(id);
      if (!record) throw new Error(SUBAGENT_MESSAGES.notFound(id));
      if (record.status !== "running") return record;
      if (Date.now() >= deadline) {
        throw new Error(SUBAGENT_MESSAGES.waitTimeout(id, timeoutMs));
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
      return poll();
    };

    return poll();
  };

  const steer = async (
    id: string,
    message: string,
    steerOpts: { readonly abort?: boolean } = {},
  ): Promise<void> => {
    const record = await getStatus(id);
    if (!record) throw new Error(SUBAGENT_MESSAGES.notFound(id));
    await enqueueSteer(sessionStore, record.sessionId, message, steerOpts);
  };

  const cleanup = async (id: string): Promise<SubagentRecord> => {
    const record = await getStatus(id);
    if (!record) throw new Error(SUBAGENT_MESSAGES.notFound(id));

    if (record.status === "running" && record.pid) {
      try {
        process.kill(record.pid);
      } catch {
        // Process already exited
      }
    }

    if (record.worktree) {
      await removeGitWorktree(record.worktree).catch(() => undefined);
    }

    return saveRecord({
      ...record,
      status: record.status === "running" ? "stopped" : record.status,
      finishedAt: record.finishedAt ?? new Date().toISOString(),
    });
  };

  return {
    spawn: spawnSubagent,
    getStatus,
    list,
    wait,
    steer,
    cleanup,
  };
};
