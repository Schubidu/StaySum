import { createRootRoute, Outlet } from "@tanstack/react-router";
import { AdminDocument } from "../../../src/feedback/admin-view";

export const Route = createRootRoute({
  component: () => <AdminDocument><Outlet /></AdminDocument>,
});
