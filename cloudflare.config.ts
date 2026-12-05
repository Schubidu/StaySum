import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "staysum",
    compatibilityDate: "2026-11-15",
    assets: {
      notFoundHandling: "single-page-application",
    },
  },
});
