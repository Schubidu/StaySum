import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/logout")({
  server: {
    handlers: {
      POST: ({ context }) => context.admin.logout(),
    },
  },
});
