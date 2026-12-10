import { createPluginManager } from "plugish";
import { createRegistry } from "./registry.js";
import type { IshaiPlugin, IshaiRegistry } from "./types.js";

export interface IshaiKernel {
  readonly registry: IshaiRegistry;
  readonly register: (
    plugin: IshaiPlugin,
    options?: { readonly options?: Readonly<Record<string, unknown>> },
  ) => void;
  readonly load: (
    specifier: string,
    options?: { readonly options?: Readonly<Record<string, unknown>> },
  ) => Promise<void>;
  readonly start: (ids?: readonly string[]) => Promise<void>;
  readonly stop: () => Promise<void>;
}

export const createIshaiKernel = (options: {
  readonly cwd: string;
}): IshaiKernel => {
  const registry = createRegistry();
  const manager = createPluginManager({
    services: { registry },
    cwd: options.cwd,
  });

  return {
    registry,
    register: (plugin, regOptions) => {
      manager.register(
        plugin as Parameters<typeof manager.register>[0],
        regOptions as Parameters<typeof manager.register>[1],
      );
    },
    load: async (specifier, loadOptions) => {
      await manager.load(
        specifier,
        loadOptions as Parameters<typeof manager.load>[1],
      );
    },
    start: async (ids) => {
      await manager.start(ids ? [...ids] : undefined);
    },
    stop: async () => {
      await manager.stop();
    },
  };
};
