import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const api = "http://127.0.0.1:" + (process.env.PORT || 8787);
// VITE_STATIC=1 builds the GitHub Pages demo (served from /pecunia/, data from exported JSON)
const pages = process.env.VITE_STATIC === "1";
export default defineConfig({
  base: pages ? "/pecunia/" : "/",
  plugins: [react(), tailwindcss()],
  server: { port: 5173, proxy: { "/api": api } },
});
