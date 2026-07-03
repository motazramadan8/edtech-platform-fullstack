import path from "path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5174,
    host: true, // listen on 0.0.0.0 so the dev server is reachable from outside the container
    watch: {
      // file events don't propagate into containers on macOS/Windows; poll when running in Docker
      usePolling: process.env.CHOKIDAR_USEPOLLING === "true",
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
