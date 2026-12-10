import { z } from "zod";
import type { ToolDefinition } from "@ishai/core";

export const htmlToReadableText = (html: string): string =>
  html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, " ")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr|br|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();

export const createWebFetchTool = (): ToolDefinition<{
  readonly url: string;
  readonly maxChars?: number;
  readonly timeoutMs?: number;
}> => ({
  name: "web_fetch",
  description: "Fetch an HTTP/HTTPS URL and return readable text (HTML tags stripped to save context).",
  category: "read",
  inputSchema: z.object({
    url: z.string().url(),
    maxChars: z.number().int().positive().optional(),
    timeoutMs: z.number().int().positive().optional(),
  }),
  execute: async ({ url, maxChars, timeoutMs }) => {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
    }

    const res = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs ?? 15_000),
      headers: { "user-agent": "ishai/0.1.0" },
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${url}`);
    }

    const contentType = res.headers.get("content-type") ?? "";
    const raw = await res.text();
    const text = contentType.includes("text/html") ? htmlToReadableText(raw) : raw;
    const limit = maxChars ?? 20_000;
    return text.length > limit ? `${text.slice(0, limit)}\n...[truncated]` : text;
  },
});
