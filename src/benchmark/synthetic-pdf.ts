import type {Row} from "./pdf-fixtures";

// A tiny deterministic PDF fixture writer, not a production PDF generator.
// Standard Helvetica / WinAnsi; no metadata, copied templates or third-party assets.
// Emit each column as an independent PDF text object to exercise geometry.
function literal(text:string){
  return Array.from(text).map(ch=>{
    const code=ch==="€"?128:ch.charCodeAt(0);
    if(code>255)throw Error("Unsupported fixture character");
    if(code<32||code>=127)return "\\"+code.toString(8).padStart(3,"0");
    return /[()\\]/.test(ch)?"\\"+ch:ch;
  }).join("");
}
export function fixturePdf(pages:Row[][]):Uint8Array{
  const objects:string[]=["<< /Type /Catalog /Pages 2 0 R >>","","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"];
  const kids:number[]=[];
  for(const rows of pages){
    const page=objects.length+1,content=page+1;kids.push(page);
    const stream=rows.map((row,i)=>{
      const cells=typeof row==="string"?[{x:40,text:row}]:row;
      return cells.map(cell=>"BT /F1 9 Tf 1 0 0 1 "+cell.x+" "+(780-i*20)+" Tm ("+literal(cell.text)+") Tj ET").join("\n");
    }).join("\n");
    objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents "+content+" 0 R >>","<< /Length "+stream.length+" >>\nstream\n"+stream+"\nendstream");
  }
  objects[1]="<< /Type /Pages /Count "+kids.length+" /Kids ["+kids.map(x=>x+" 0 R").join(" ")+"] >>";
  let pdf="%PDF-1.4\n";const offsets=[0];
  for(const [i,obj] of objects.entries()){offsets.push(pdf.length);pdf+=(i+1)+" 0 obj\n"+obj+"\nendobj\n";}
  const xref=pdf.length;
  pdf+="xref\n0 "+offsets.length+"\n0000000000 65535 f \n"+offsets.slice(1).map(o=>String(o).padStart(10,"0")+" 00000 n \n").join("")+"trailer\n<< /Size "+offsets.length+" /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n";
  return new TextEncoder().encode(pdf);
}
