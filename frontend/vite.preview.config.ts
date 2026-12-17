import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";

const frontend = import.meta.dirname;
const repo = path.resolve(frontend, "..");
const example = path.join(repo, "scripts/tests/brand/example");

export default defineConfig({
  root: path.join(frontend, "preview"),
  base: "./",
  publicDir: false,
  plugins: [
    {
      name: "preview-tailwind-sources",
      enforce: "pre",
      transform(code, id) {
        if (id !== path.join(frontend, "src/index.css")) return;
        const sources = ["frontend/src/preview", "frontend/src/components/kit", "clients/_standard-landing"];
        return code.replace('@import "tailwindcss";', '@import "tailwindcss" source(none);')
          + sources.map((dir) => `\n@source "${path.join(repo, dir).replaceAll("\\", "/")}";`).join("");
      },
    },
    react(),
    tailwind(),
  ],
  resolve: {
    dedupe: ["react", "react-dom", "react-router-dom", "motion", "lucide-react"],
    alias: {
      "@": path.join(frontend, "src"),
      "virtual:preview-landing": path.join(example, "landing.json"),
      "virtual:preview-portrait": path.join(example, "public/student/portrait.png"),
    },
  },
  build: {
    outDir: path.join(frontend, "dist-preview"),
    emptyOutDir: true,
    modulePreload: { polyfill: false },
  },
});
