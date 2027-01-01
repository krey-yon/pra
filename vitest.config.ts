import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "src/**/*.test.{ts,tsx,js,mjs}",
      "eval/**/*.test.{ts,tsx,js,mjs}",
      "scripts/**/*.test.{ts,tsx,js,mjs}",
    ],
    passWithNoTests: true,
  },
});
