import { existsSync } from "node:fs";
import path from "path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { brandHtml, clientPublicDir } from "../clients/vite-brand-plugin";

// White-label: choose the client at build time (default keeps Captain English).
const CLIENT = process.env.VITE_CLIENT || "captain-english";
const clientDir = path.resolve(__dirname, "../clients", CLIENT);
const { BRAND } = await import(path.join(clientDir, "brand.ts"));

/**
 * Tailwind v4 only scans the app root (frontend/) for class names, and client folders live in ../clients,
 * so a client's own Tailwind classes would never be generated. Add the SELECTED client folder (and only
 * that one) as a source, so other clients' classes never land in this build. Folder path only, no client names.
 */
const clientSourceDir = path.resolve(clientDir).replace(/\\/g, "/"); // absolute, forward slashes on every OS
// A client with a landing.json renders the shared standard landing (clients/_standard-landing/): its classes are
// generated for that client only, so a client with its own landing builds exactly as before.
const standardLandingDir = path.resolve(__dirname, "../clients/_standard-landing").replace(/\\/g, "/");
const usesStandardLanding = existsSync(path.join(clientDir, "landing.json"));
const clientTailwindSource = {
  name: "client-tailwind-source",
  enforce: "pre" as const,
  transform(code: string, id: string) {
    if (!id.split("?")[0].endsWith("/src/index.css")) return;
    const standard = usesStandardLanding ? `@source "${standardLandingDir}";\n` : "";
    return `${code}\n@source "${clientSourceDir}";\n${standard}`;
  },
};

export default defineConfig({
  // Only the selected client's public files (clients/<slug>/public/student/), in dev and build.
  publicDir: clientPublicDir(clientDir, BRAND, "student"),
  plugins: [clientTailwindSource, react(), tailwindcss(), brandHtml(BRAND, "student")],
  server: {
    host: true, // listen on 0.0.0.0 so the dev server is reachable from outside the container
    watch: {
      // file events don't propagate into containers on macOS/Windows; poll when running in Docker
      usePolling: process.env.CHOKIDAR_USEPOLLING === "true",
    },
  },
  resolve: {
    // Client folders live outside the app root; resolve their bare imports from this app.
    dedupe: ["react", "react-dom", "react-router-dom", "react/jsx-runtime", "motion", "gsap", "lenis", "lucide-react"],
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@client": clientDir,
    },
  },
});
