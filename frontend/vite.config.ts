import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { compactPublicDataPlugin } from "./build/compact-public-data.mjs";

export default defineConfig(({ mode }) => {
  const reusePublicData = mode === "pages-ui";
  return {
    base: process.env.VITE_BASE_PATH || "/",
    build: { copyPublicDir: !reusePublicData },
    plugins: reusePublicData ? [react()] : [react(), compactPublicDataPlugin()],
  };
});
