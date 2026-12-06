import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/export")({
  server: {
    handlers: {
      GET: ({ context }) => context.admin.exportSnapshot(),
    },
  },
});
