import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createIshaiKernel, type ToolDefinition } from "@ishai/core";
import {
  createCodemodePlugin,
  executeCodemode,
  generateCodemodePrompt,
  validateCodemodeAst,
} from "./index.js";

const makeSampleTools = (): readonly ToolDefinition[] => [
  {
    name: "read",
    description: "Read a file",
    category: "read",
    inputSchema: z.object({ path: z.string() }),
    execute: async ({ path }: { readonly path: string }) => `file:${path}`,
  } as unknown as ToolDefinition,
  {
    name: "bash",
    description: "Run a shell command",
    category: "exec",
    inputSchema: z.object({ command: z.string() }),
    execute: async ({ command }: { readonly command: string }) => `ran:${command}`,
  } as unknown as ToolDefinition,
  {
    name: "slow",
    description: "Slow mock tool",
    category: "read",
    inputSchema: z.object({ ms: z.number() }),
    execute: async ({ ms }: { readonly ms: number }) =>
      new Promise<string>((resolve) => setTimeout(() => resolve("done"), ms)),
  } as unknown as ToolDefinition,
];

describe("@ishai/codemode", () => {
  it("validates JavaScript syntax with acorn and blocks forbidden sandbox-escape constructs", () => {
    expect(() => validateCodemodeAst("const x = await tools.read({ path: 'a.txt' }); return x;")).not.toThrow();
    expect(() => validateCodemodeAst("const x = (")).toThrow(/Syntax error/);
    expect(() => validateCodemodeAst("return process.env;")).toThrow(/Forbidden identifier "process"/);
    expect(() => validateCodemodeAst("const fs = require('fs');")).toThrow(/Forbidden identifier "require"/);
    expect(() => validateCodemodeAst("return eval('1+1');")).toThrow(/Forbidden identifier "eval"/);
    expect(() => validateCodemodeAst("return import('node:fs');")).toThrow(/Dynamic import/);
  });

  it("executes multi-tool async JS snippets in a vm sandbox while enforcing tool policies", async () => {
    const tools = makeSampleTools();
    const policySpy = vi.fn(async (tool: ToolDefinition) =>
      tool.name === "bash" ? ("deny" as const) : ("allow" as const),
    );

    const okResult = await executeCodemode({
      code: `
        const a = await tools.read({ path: "one.txt" });
        const b = await tools.read({ path: "two.txt" });
        console.log("combined", a, b);
        return [a, b].join("+");
      `,
      tools,
      cwd: process.cwd(),
      evaluatePolicy: policySpy,
    });

    expect(okResult.value).toBe("file:one.txt+file:two.txt");
    expect(okResult.logs).toEqual(["combined file:one.txt file:two.txt"]);

    // Denied tool inside codemode must fail cleanly instead of bypassing policy
    await expect(
      executeCodemode({
        code: `return await tools.bash({ command: "ssh host" });`,
        tools,
        cwd: process.cwd(),
        evaluatePolicy: policySpy,
      }),
    ).rejects.toThrow(/denied by policy/i);
  });

  it("generates system prompt instructions and registers as a plugish plugin", async () => {
    const tools = makeSampleTools();
    const promptText = generateCodemodePrompt(tools);
    expect(promptText).toContain("Code Mode");
    expect(promptText).toContain("tools.read");
    expect(promptText).toContain("tools.bash");
    expect(promptText).toContain("Promise<string>");
    expect(promptText).toContain("timeoutMs");

    const kernel = createIshaiKernel({ cwd: process.cwd() });
    kernel.register({
      id: "base-tools",
      activate: ({ services }) => {
        tools.forEach((t) => services.registry.registerTool(t));
      },
    });
    kernel.register(
      createCodemodePlugin({
        evaluatePolicy: async () => "allow",
      }),
    );

    await kernel.start();
    const cmTool = kernel.registry.getTool("codemode");
    expect(cmTool).toBeDefined();

    const output = await cmTool!.execute(
      { code: `const x = await tools.read({ path: "hi.md" }); return x.toUpperCase();`, timeoutMs: 5000 },
      { cwd: process.cwd() },
    );
    expect(output).toContain("FILE:HI.MD");

    // Per-call timeoutMs overrides default plugin timeout
    await expect(
      cmTool!.execute(
        { code: `return await tools.slow({ ms: 200 });`, timeoutMs: 30 },
        { cwd: process.cwd() },
      ),
    ).rejects.toThrow(/timed out after 30ms/i);

    const promptVars = kernel.registry.listPromptVariables();
    const rendered = await promptVars.codemode?.({ cwd: process.cwd() });
    expect(rendered).toContain("tools.read");
    expect(rendered).not.toContain("tools.codemode");

    await kernel.stop();
  });
});
