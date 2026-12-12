import { defineConfig } from "@playwright/test";
import appConfig from "./playwright.config";

export default defineConfig(appConfig, {
  testDir: "./video",
  testMatch: "record.spec.ts",
  workers: 1,
  timeout: 45_000,
});
