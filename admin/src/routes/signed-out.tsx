import { createFileRoute } from "@tanstack/react-router";
import { SignedOutPage } from "../../../src/feedback/admin-view";

export const Route = createFileRoute("/signed-out")({
  component: SignedOutPage,
});
