import { defineConfig } from "vite";

// Published with GitHub Pages from the docs/ folder of the main branch:
// https://ryos0562.github.io/ride-or-awalk/
export default defineConfig({
  base: "/ride-or-awalk/",
  build: { outDir: "docs", emptyOutDir: true },
  worker: { format: "es" },
});
