import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    // Client folders live outside the app root; resolve their bare imports from this app (as vite.config.ts does).
    dedupe: ["react", "react-dom", "react-router-dom", "react/jsx-runtime", "react/jsx-dev-runtime", "motion", "gsap", "lenis", "lucide-react"],
    alias: { "@": path.resolve(__dirname, "./src"), "@client": path.resolve(__dirname, "../clients/captain-english") },
  },
  test: { environment: "jsdom", include: ["src/**/*.test.{ts,tsx}"], setupFiles: ["./src/test/setup.ts"] },
});
