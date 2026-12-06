import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/auth/aletsaf/callback")({
  server: {
    handlers: {
      GET: ({ context }) => context.admin.callback(),
    },
  },
});
