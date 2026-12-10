import type { LanguageModelV1 } from "@cliai/providers";
import type { LlmInvokeFn } from "@cliai/core";

export interface GlobalCliOptions {
  readonly config?: string;
  readonly provider?: string;
  readonly model?: string;
  readonly quiet?: boolean;
  readonly verbose?: boolean;
  readonly debug?: boolean;
  readonly format?: boolean;
  readonly yolo?: boolean;
  readonly json?: boolean;
  readonly jsonl?: boolean;
}

export interface CliRuntimeDeps {
  readonly cwd: string;
  readonly homeDir?: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly stdin: NodeJS.ReadableStream;
  readonly stdout: NodeJS.WritableStream;
  readonly stderr: NodeJS.WritableStream;
  readonly isTTY: boolean;
  readonly createLlm?: (model: LanguageModelV1) => LlmInvokeFn;
  readonly streamCat?: (params: {
    readonly model: LanguageModelV1;
    readonly prompt: string;
    readonly system?: string;
    readonly onTextDelta: (delta: string) => void;
  }) => Promise<string>;
}
