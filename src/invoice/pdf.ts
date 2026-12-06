import type { PDFDocumentProxy } from "pdfjs-dist";
import type { DocumentSource } from "./model";
import { readPdfText } from "./pdf-text";
export { groupTextFragments } from "./pdf-text";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

export type LoadedInvoice = { pdf: PDFDocumentProxy; document: DocumentSource };

/** File bytes stay in the browser. Abort destroys the in-flight PDF.js worker immediately. */
export async function loadInvoicePdf(file: File, signal?: AbortSignal): Promise<LoadedInvoice> {
  function checkAbort() {
    if (signal?.aborted) throw new DOMException("PDF extraction cancelled", "AbortError");
  }

  checkAbort();
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  checkAbort();
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const sourceBytes = new Uint8Array(await file.arrayBuffer());
  checkAbort();
  const loading = pdfjs.getDocument({ data: sourceBytes, useSystemFonts: true });
  const cancelTask = () => { void loading.destroy().catch(() => undefined); };
  signal?.addEventListener("abort", cancelTask, { once: true });

  try {
    checkAbort();
    const pdf = await loading.promise;
    const document = await readPdfText(pdf, pdfjs.Util.transform, checkAbort);
    checkAbort();
    return { pdf, document };
  } catch (error) {
    await loading.destroy();
    throw error;
  } finally {
    signal?.removeEventListener("abort", cancelTask);
  }
}
