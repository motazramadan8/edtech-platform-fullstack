import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "./src"), "@client": path.resolve(__dirname, "../clients/captain-english"),
    // the brand plugin's icon mark module (vite.config.ts): a fixed test URL
    "virtual:brand-iconmark": path.resolve(__dirname, "./src/test/brandIconmark.stub.ts") } },
  test: { environment: "jsdom", include: ["src/**/*.test.{ts,tsx}"], setupFiles: ["./src/test/setup.ts"] },
});
