import type { Category, DocumentSource, Evidence, ExtractedItem, Extraction, Tax } from "../invoice/model";
export type BenchmarkCase = { id: string; document: DocumentSource; expected: Extraction; expectedGroups: readonly ExpectedGroup[] };
export type ExpectedGroup = { category: Category; tax: string; gross: string | null; net: string | null; vat: string | null; count: number };
const ref = (line: string, text: string, start?: number): Evidence => ({line, text, ...(start === undefined ? {} : {start})});
const rate = (line: string, text: string): Tax => ({kind:"rate", evidence:ref(line,text)});
const unknown: Tax = {kind:"unknown"};
const item = (line: string, description: string, category: Category, gross: Evidence | undefined, tax: Tax, net?: Evidence, taxAmount?: Evidence): ExtractedItem => ({description:ref(line,description),category,gross,tax,net,taxAmount});
const group = (category: Category, tax: string, gross: string | null, count = 1, net: string | null = null, vat: string | null = null): ExpectedGroup => ({category,tax,gross,net,vat,count});
function make(id: string, pages: string[][], expected: Extraction, expectedGroups: ExpectedGroup[]): BenchmarkCase {
  return {id, document:{pageCount:pages.length,lines:pages.flatMap((lines,p)=>lines.map((text,i)=>({id:"P"+(p+1)+"L"+(i+1),page:p+1,text,box:{x:.08,y:(i+1)/(lines.length+2),width:.84,height:.035}})))},expected,expectedGroups};
}
export const corpus: readonly BenchmarkCase[] = [
  make("split-breakfast-legend", [["Hotel Fiktiv EUR","Zimmer 84,00 A","Frühstück Speisen 12,00 A","Frühstück Getränke 6,00 B","A = 7% | B = 19%","Rechnungsbetrag brutto 102,00","Kartenzahlung 102,00"]], {
    currency:ref("P1L1","EUR"),grossTotal:ref("P1L6","102,00"),unresolved:[],items:[
      item("P1L2","Zimmer","accommodation",ref("P1L2","84,00"),rate("P1L5","7%")),
      item("P1L3","Frühstück Speisen","breakfast",ref("P1L3","12,00"),rate("P1L5","7%")),
      item("P1L4","Frühstück Getränke","breakfast",ref("P1L4","6,00"),rate("P1L5","19%"))]
  },[group("accommodation","7 %","8400"),group("breakfast","7 %","1200"),group("breakfast","19 %","600")]),
  make("multiline-multipage-credit", [["Synthetic Hotel EUR","Gross charges / tax code","Room night","95.00 X","Page subtotal 95.00"],["Gross charges / tax code","Room night","95.00 X","Room discount -10.00 X","Parking 20.00 Y","X: 7% / Y: 19%","Invoice gross 200.00","Deposit paid 50.00","Balance due 150.00"]], {
    currency:ref("P1L1","EUR"),grossTotal:ref("P2L7","200.00"),unresolved:[],items:[
      item("P1L3","Room night","accommodation",ref("P1L4","95.00"),rate("P2L6","7%")),
      item("P2L2","Room night","accommodation",ref("P2L3","95.00"),rate("P2L6","7%")),
      item("P2L4","Room discount","accommodation",ref("P2L4","-10.00"),rate("P2L6","7%")),
      item("P2L5","Parking","parking",ref("P2L5","20.00"),rate("P2L6","19%"))]
  },[group("accommodation","7 %","18000",3),group("parking","19 %","2000")]),
  make("net-tax-gross-repeated", [["Hotel Fiktiv EUR","Leistung | Netto | USt | Brutto | Satz","Frühstück 10,00 0,70 10,70 7%","Frühstück 10,00 1,90 11,90 19%","Kurtaxe 5,00 0,00 5,00 nicht steuerbar","Gesamt brutto 27,60"]], {
    currency:ref("P1L1","EUR"),grossTotal:ref("P1L6","27,60"),unresolved:[],items:[
      item("P1L3","Frühstück","breakfast",ref("P1L3","10,70"),rate("P1L3","7%"),ref("P1L3","10,00"),ref("P1L3","0,70",16)),
      item("P1L4","Frühstück","breakfast",ref("P1L4","11,90"),rate("P1L4","19%"),ref("P1L4","10,00"),ref("P1L4","1,90",16)),
      item("P1L5","Kurtaxe","city_tax",ref("P1L5","5,00",18),{kind:"outside_scope",evidence:ref("P1L5","nicht steuerbar")},ref("P1L5","5,00",8),ref("P1L5","0,00"))]
  },[group("breakfast","7 %","1070",1,"1000","70"),group("breakfast","19 %","1190",1,"1000","190"),group("city_tax","outside_scope","500",1,"500","0")]),
  make("unsplit-package", [["Pension Muster EUR","Arrangement Zimmer + Frühstück 120,00 brutto","MwSt. enthalten, Aufteilung nicht angegeben","Rechnung brutto 120,00","bezahlt 120,00"]], {
    currency:ref("P1L1","EUR"),grossTotal:ref("P1L4","120,00"),unresolved:["Package tax allocation not stated"],items:[
      item("P1L2","Arrangement Zimmer + Frühstück","package",ref("P1L2","120,00"),unknown)]
  },[group("package","unknown","12000")]),
  make("zero-exempt-unknown", [["Hotel Sample EUR","Brutto","City Tax 4,00 nicht steuerbar","Service 3,00 steuerfrei","WLAN 2,00 0%","Garage 9,00","Rechnung 18,00"]], {
    currency:ref("P1L1","EUR"),grossTotal:ref("P1L7","18,00"),unresolved:["Garage tax not stated"],items:[
      item("P1L3","City Tax","city_tax",ref("P1L3","4,00"),{kind:"outside_scope",evidence:ref("P1L3","nicht steuerbar")}),
      item("P1L4","Service","other",ref("P1L4","3,00"),{kind:"exempt",evidence:ref("P1L4","steuerfrei")}),
      item("P1L5","WLAN","other",ref("P1L5","2,00"),rate("P1L5","0%")),
      item("P1L6","Garage","parking",ref("P1L6","9,00"),unknown)]
  },[group("city_tax","outside_scope","400"),group("other","exempt","300"),group("other","0 %","200"),group("parking","unknown","900")]),
  make("ocr-like-incomplete", [["HOTEL SAMPLE EUR","Gross charges","R0om charge 80,00 7%","Breakfast 1O,OO 19%","Invoice gross 90,00"]], {
    currency:ref("P1L1","EUR"),grossTotal:ref("P1L5","90,00"),unresolved:["Breakfast amount illegible"],items:[
      item("P1L3","R0om charge","accommodation",ref("P1L3","80,00"),rate("P1L3","7%"))]
  },[group("accommodation","7 %","8000")])
];

// Additional challenge cases, scored separately from the six-case development set.
// New cases are not included in the instructions or used as few-shot examples.
export const challengeCorpus: readonly BenchmarkCase[] = [
  make("challenge-reordered-codes", [["Sample Lodge EUR","Gross charges","Morning meal food 8.00 Y","Morning meal beverages 4.00 X","Overnight stay 60.00 Y","X: 19% / Y: 7%","Invoice total 72.00","Card payment 72.00"]], {
    currency:ref("P1L1","EUR"),grossTotal:ref("P1L7","72.00"),unresolved:[],items:[
      item("P1L3","Morning meal food","breakfast",ref("P1L3","8.00"),rate("P1L6","7%")),
      item("P1L4","Morning meal beverages","breakfast",ref("P1L4","4.00"),rate("P1L6","19%")),
      item("P1L5","Overnight stay","accommodation",ref("P1L5","60.00"),rate("P1L6","7%"))]
  },[group("breakfast","7 %","800"),group("breakfast","19 %","400"),group("accommodation","7 %","6000")]),
  make("challenge-mixed-bases", [["Sample Inn EUR","Net | VAT | Gross","Garage fee 25.00 4.75 29.75 19%","Internet access 2.00 0.00 2.00 0%","Invoice gross 31.75","Deposit paid 10.00","Balance due 21.75"]], {
    currency:ref("P1L1","EUR"),grossTotal:ref("P1L5","31.75"),unresolved:[],items:[
      item("P1L3","Garage fee","parking",ref("P1L3","29.75"),rate("P1L3","19%"),ref("P1L3","25.00"),ref("P1L3","4.75")),
      item("P1L4","Internet access","other",ref("P1L4","2.00",26),rate("P1L4","0%"),ref("P1L4","2.00",16),ref("P1L4","0.00"))]
  },[group("parking","19 %","2975",1,"2500","475"),group("other","0 %","200",1,"200","0")])
];
