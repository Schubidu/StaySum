import type { PDFDocumentProxy } from "pdfjs-dist";
import type { SourceBox, SourceLine, DocumentSource } from "./model";
type TextFragment = { text: string; x: number; y: number; width: number; height: number };
function clamp(value: number): number { return Math.min(1, Math.max(0, value)); }
function combineBox(parts: TextFragment[]): SourceBox {
  const x = Math.min(...parts.map(p => p.x));
  const y = Math.min(...parts.map(p => p.y));
  return {
    x: clamp(x),
    y: clamp(y),
    width: clamp(Math.max(...parts.map(p => p.x + p.width)) - x),
    height: clamp(Math.max(...parts.map(p => p.y + p.height)) - y),
  };
}

/** Convert PDF.js text fragments to page-relative, selectable evidence lines. */
export function groupTextFragments(fragments: TextFragment[], page: number): SourceLine[] {
  const rows: TextFragment[][] = [];
  for (const fragment of [...fragments].sort((a,b) => a.y-b.y || a.x-b.x)) {
    const row = rows.find(r => Math.abs(r[0]!.y - fragment.y) <= 0.006);
    if (row) row.push(fragment);
    else rows.push([fragment]);
  }
  return rows.map((row, index) => {
    row.sort((a,b) => a.x-b.x);
    return {
      id: "page-" + page + "-line-" + (index + 1),
      page,
      text: row.map(fragment => fragment.text.trim()).filter(Boolean).join(" ").replace(/\s+/g," ").trim(),
      box: combineBox(row),
    };
  }).filter(x => x.text.length > 0);
}


export async function readPdfText(pdf:PDFDocumentProxy,transformMatrix:(a:number[],b:number[])=>number[],checkAbort:()=>void=()=>{}):Promise<DocumentSource>{
  const lines: SourceLine[] = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    checkAbort();
    const page = await pdf.getPage(pageNumber);
    checkAbort();
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    checkAbort();
    const fragments: TextFragment[] = [];
    for (const item of content.items) {
      if (!("str" in item) || !item.str.trim()) continue;
      const transform = transformMatrix(viewport.transform, item.transform);
      const [, , c, d, x, y] = transform;
      if(c===undefined||d===undefined||x===undefined||y===undefined||![c,d,x,y].every(Number.isFinite))throw Error("Invalid PDF text transform");
      const height = Math.max(1, Math.hypot(c, d));
      fragments.push({
        text: item.str,
        x: clamp(x / viewport.width),
        y: clamp((y - height) / viewport.height),
        width: clamp(Math.abs(item.width) / viewport.width),
        height: clamp(height / viewport.height),
      });
    }
    lines.push(...groupTextFragments(fragments, pageNumber));
    page.cleanup();
  }

  checkAbort();
  return {lines,pageCount:pdf.numPages};
}
