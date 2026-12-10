import { parse, type Node } from "acorn";
import { CODEMODE_MESSAGES } from "./messages.js";

const FORBIDDEN_IDENTIFIERS = new Set([
  "process",
  "require",
  "module",
  "exports",
  "global",
  "globalThis",
  "Function",
  "eval",
  "__dirname",
  "__filename",
  "constructor",
  "__proto__",
  "prototype",
]);

type AstNode = Node & Record<string, unknown>;

const isAstNode = (value: unknown): value is AstNode =>
  typeof value === "object" &&
  value !== null &&
  "type" in value &&
  typeof (value as { type?: unknown }).type === "string";

const childValues = (node: AstNode): readonly AstNode[] =>
  Object.entries(node)
    .filter(([key]) => key !== "type" && key !== "start" && key !== "end")
    .flatMap(([, val]): readonly AstNode[] => {
      if (Array.isArray(val)) {
        return val.filter(isAstNode);
      }
      return isAstNode(val) ? [val] : [];
    });

const walkAndValidate = (node: AstNode): void => {
  if (node.type === "ImportExpression") {
    throw new Error(CODEMODE_MESSAGES.forbiddenDynamicImport);
  }

  if (node.type === "Identifier" && typeof node.name === "string") {
    if (FORBIDDEN_IDENTIFIERS.has(node.name)) {
      throw new Error(CODEMODE_MESSAGES.forbiddenIdentifier(node.name));
    }
  }

  childValues(node).forEach(walkAndValidate);
};

export const validateCodemodeAst = (code: string): void => {
  const wrapped = `(async () => {\n${code}\n})`;
  let ast: Node;
  try {
    ast = parse(wrapped, {
      ecmaVersion: 2022,
      sourceType: "script",
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(CODEMODE_MESSAGES.syntaxError(detail));
  }

  walkAndValidate(ast as AstNode);
};
