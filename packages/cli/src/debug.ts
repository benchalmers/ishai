export interface DebugLogger {
  readonly enabled: boolean;
  readonly log: (scope: string, message: string, details?: Readonly<Record<string, unknown>>) => void;
}

const formatTimestamp = (): string => new Date().toISOString().slice(11, 23);

export const createDebugLogger = (
  enabled: boolean,
  stderr: NodeJS.WritableStream,
): DebugLogger => ({
  enabled,
  log: (scope, message, details) => {
    if (!enabled) return;
    const suffix = details ? ` ${JSON.stringify(details)}` : "";
    stderr.write(`[debug ${formatTimestamp()}] ${scope}: ${message}${suffix}\n`);
  },
});
