import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:4173";

export default defineConfig({
  use: { browserName: "chromium", baseURL },
  webServer: { command: "npm run serve", url: baseURL },
});
