import { render, screen, cleanup } from "@testing-library/react";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { routeTree } from "./routeTree.gen";

beforeEach(() => {
  // The router scrolls after navigation. jsdom has no layout or scroll API.
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function open(path: string) {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  return render(<RouterProvider router={router} />);
}

describe("public file-based routing", () => {
  it("renders the existing local invoice analysis at the root", async () => {
    open("/");
    expect(await screen.findByRole("heading", { name: "Hotelrechnung aufschlüsseln" })).toBeVisible();
  });

  it("provides an accessible return link for unknown paths", async () => {
    open("/not-a-route");
    expect(await screen.findByRole("heading", { name: "Seite nicht gefunden" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Zur Rechnungsanalyse" })).toHaveAttribute("href", "/");
  });
});
