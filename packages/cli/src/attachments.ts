import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import type { MessageAttachment } from "@ishai/core";

const IMAGE_MIME: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

const FILE_MIME: Readonly<Record<string, string>> = {
  ".pdf": "application/pdf",
};

export const loadAttachment = async (
  filePath: string,
  cwd: string,
): Promise<MessageAttachment> => {
  const fullPath = resolve(cwd, filePath);
  const ext = extname(fullPath).toLowerCase();

  const imageMime = IMAGE_MIME[ext];
  if (imageMime) {
    const data = await readFile(fullPath);
    return { path: filePath, mimeType: imageMime, kind: "image", data };
  }

  const fileMime = FILE_MIME[ext];
  if (fileMime) {
    const data = await readFile(fullPath);
    return { path: filePath, mimeType: fileMime, kind: "file", data };
  }

  const text = await readFile(fullPath, "utf8");
  return { path: filePath, mimeType: "text/plain", kind: "text", data: text };
};

export const loadAttachments = async (
  paths: readonly string[] | undefined,
  cwd: string,
): Promise<readonly MessageAttachment[]> => {
  if (!paths || paths.length === 0) return [];
  return Promise.all(paths.map((p) => loadAttachment(p, cwd)));
};
