import path from "path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { brandHtml, clientPublicDir } from "../clients/vite-brand-plugin";

// White-label: choose the client at build time (default keeps Captain English).
const CLIENT = process.env.VITE_CLIENT || "captain-english";
const clientDir = path.resolve(__dirname, "../clients", CLIENT);
const { BRAND } = await import(path.join(clientDir, "brand.ts"));

export default defineConfig({
  define: process.env.RUNTIME_API === "1" ? { "import.meta.env.VITE_API_URL": "window.__EDTECH_API_URL__" } : {},
  // Only the selected client's public files (clients/<slug>/public/dashboard/), in dev and build.
  publicDir: clientPublicDir(clientDir, BRAND, "dashboard"),
  plugins: [react(), tailwindcss(), brandHtml(BRAND, "admin")],
  server: {
    port: 5174,
    host: true, // listen on 0.0.0.0 so the dev server is reachable from outside the container
    watch: {
      // file events don't propagate into containers on macOS/Windows; poll when running in Docker
      usePolling: process.env.CHOKIDAR_USEPOLLING === "true",
    },
  },
  resolve: {
    // Client folders live outside the app root; resolve their bare imports from this app.
    dedupe: ["react", "react-dom", "react-router-dom", "react/jsx-runtime"],
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@client": clientDir,
    },
  },
});
