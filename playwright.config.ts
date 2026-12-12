import { defineConfig } from "@playwright/test";

const built = process.env.PLAYWRIGHT_SITE === "1";
const port = built ? 4173 : 5173;
const basePath = built ? "/sumback/" : "/";
const baseURL = `http://127.0.0.1:${port}${basePath}`;

export default defineConfig({
  testDir: "./e2e",
  use: { baseURL, browserName: "chromium", viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 },
  webServer: {
    command: `npm run ${built ? "preview" : "dev"} -- --host 127.0.0.1 --port ${port} --strictPort${built ? ` --base ${basePath}` : ""}`,
    url: baseURL,
  },
});
