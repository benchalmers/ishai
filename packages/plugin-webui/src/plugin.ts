import type { CliaiPlugin } from "@cliai/core";
import { startWebUiServer, type WebUiServerOptions } from "./server.js";

export const createWebUiPlugin = (options: WebUiServerOptions): CliaiPlugin => ({
  id: "@cliai/plugin-webui",
  version: "0.1.0",
  activate: async ({ services }) => {
    const server = await startWebUiServer(options);
    services.registry.registerQuestionUi(server.askQuestion);
    return {
      exports: { url: server.url, port: server.port },
      dispose: async () => {
        await server.close();
      },
    };
  },
});
