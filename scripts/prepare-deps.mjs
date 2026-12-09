import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const hconfigDir = resolve("packages/config/node_modules/@hconfig/core");
const distIndex = join(hconfigDir, "dist", "facade.js");

if (existsSync(hconfigDir) && !existsSync(distIndex)) {
  const srcDir = join(hconfigDir, "src");
  const files = readdirSync(srcDir)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => join(srcDir, f));

  const tscBin = resolve(
    "node_modules/.bin",
    process.platform === "win32" ? "tsc.cmd" : "tsc",
  );

  try {
    execFileSync(
      tscBin,
      [
        "--outDir",
        join(hconfigDir, "dist"),
        "--rootDir",
        srcDir,
        "--module",
        "NodeNext",
        "--moduleResolution",
        "NodeNext",
        "--target",
        "ES2022",
        "--declaration",
        "--esModuleInterop",
        "--skipLibCheck",
        ...files,
      ],
      { cwd: hconfigDir, stdio: "inherit", shell: process.platform === "win32" },
    );
  } catch {
    if (!existsSync(distIndex)) {
      throw new Error("Failed to build @hconfig/core dist artifacts");
    }
  }
}
