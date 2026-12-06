import { createRootRoute, Link, Outlet } from "@tanstack/react-router";

export const Route = createRootRoute({
  component: Outlet,
  notFoundComponent: () => (
    <main>
      <h1>Seite nicht gefunden</h1>
      <Link to="/">Zur Rechnungsanalyse</Link>
    </main>
  ),
});
