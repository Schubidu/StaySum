import { createFileRoute } from "@tanstack/react-router";
import { ReviewPage } from "../../../src/feedback/admin-view";

export const Route = createFileRoute("/")({
  server: {
    handlers: {
      GET: async ({ context, next }) => {
        const review = await context.admin.review();
        return review instanceof Response ? review : next({ context: { review } });
      },
    },
  },
  beforeLoad: ({ serverContext }) => ({ review: serverContext?.review }),
  component: Review,
});

function Review() {
  const { review } = Route.useRouteContext();
  if (!review) throw new Error("Missing admin view context");
  return <ReviewPage {...review} />;
}
