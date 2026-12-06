import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/decision")({
  server: {
    handlers: {
      POST: ({ context }) => context.admin.decide(),
    },
  },
});
