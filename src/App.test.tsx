import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import App from "./App";
import { analyzeDocument } from "./invoice/poc";

const demoLoad = vi.hoisted(() => {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
});
vi.mock("./invoice/fixture", async importOriginal => {
  await demoLoad.promise;
  return importOriginal();
});
const uploaded = {
  pageCount: 1,
  lines: ["EUR", "Room gross 75.00 VAT 7%", "Invoice total 75.00"].map((text,index) => ({
    id: String(index), page: 1, text, box: { x: 0, y: 0, width: 1, height: 1 },
  })),
};
vi.mock("./invoice/pdf", () => ({
  loadInvoicePdf: async () => ({ document: uploaded, pdf: { loadingTask: { destroy: async () => undefined } } }),
}));
const analyze = vi.fn(async () => analyzeDocument(uploaded));
vi.mock("./invoice/run-poc", () => ({ analyzeLocally: () => analyze() }));

it("does not label a newly uploaded PDF as the demo after a late import", async () => {
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "Beispiel ansehen" }));
  fireEvent.change(screen.getByLabelText("PDF auswählen"), {
    target: { files: [new File(["synthetic"], "local.pdf", { type: "application/pdf" })] },
  });
  expect(await screen.findByText("Rechnerisch stimmig · Zuordnungen prüfen")).toBeVisible();
  await act(async () => {
    demoLoad.resolve();
    await import("./invoice/fixture");
  });
  expect(screen.queryByText("Fiktive Beispielrechnung")).not.toBeInTheDocument();
  expect(analyze).toHaveBeenCalledTimes(1);
});
