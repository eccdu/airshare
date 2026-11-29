import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: process.env.VITE_BASE_PATH || "/airshare/",
  plugins: [react()],
  build: {
    outDir: "dist",
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ["react", "react-dom", "react-router-dom", "lucide-react"],
          pdf: ["pdfjs-dist"],
          office: ["mammoth", "xlsx", "jszip"],
          cad: ["three", "dxf-parser"]
        }
      }
    }
  }
});
