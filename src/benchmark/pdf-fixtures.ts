import type {Category} from "../invoice/model";

export type Expected={category:Category;tax:string;gross:number|null;net:number|null;vat:number|null;count:number};
export type Cell={x:number;text:string};
export type Row=string|Cell[];
export type Fixture={id:string;description:string;pages:Row[][];groups:Expected[];total:number|null;printed:number|null;reconciliation:"match"|"mismatch"|"unknown";review:boolean;unsupported?:boolean};
const g=(category:Category,tax:string,gross:number|null,count=1,net:number|null=null,vat:number|null=null):Expected=>({category,tax,gross,net,vat,count});
function one(id:string,description:string,rows:Row[],groups:Expected[],total:number|null,printed:number|null=total,review=false):Fixture{
  return {id,description,pages:[["SYNTHETIC TEST INVOICE",...rows]],groups,total,printed,reconciliation:total===null||printed===null?"unknown":total===printed?"match":"mismatch",review};
}
const c=(...text:string[]):Cell[]=>text.map((t,i)=>({x:[40,225,315,395,465,525][i]!,text:t}));
export const pdfFixtures:Fixture[]=[
  one("01-simple-gross","Single gross line with explicit currency",["EUR","Brutto","Zimmer 75,00 7%","Rechnung 75,00"],[g("accommodation","7 %",7500)],7500),
  one("02-split-breakfast","Two tax rates within breakfast",["EUR","Brutto","Frühstück Speisen 14,00 7%","Frühstück Getränke 4,00 19%","Gesamt 18,00"],[g("breakfast","7 %",1400),g("breakfast","19 %",400)],1800),
  one("03-tax-codes","Legend printed after positions",["EUR","Brutto","Zimmer 90,00 Z","Parkplatz 8,00 P","P = 19% | Z = 7%","Gesamt 98,00"],[g("accommodation","7 %",9000),g("parking","19 %",800)],9800),
  one("04-mixed-treatment","Zero, exempt and outside-scope",["EUR","Brutto","Kurtaxe 4,00 nicht steuerbar","WLAN 3,00 0%","Service 5,00 steuerfrei","Gesamt 12,00"],[g("city_tax","outside_scope",400),g("other","0 %",300),g("other","exempt",500)],1200),
  one("05-negative-room","Negative service-specific discount",["EUR","Brutto","Room 110.00 7%","Room discount -10.00 7%","Invoice total 100.00"],[g("accommodation","7 %",10000,2)],10000),
  one("06-unknown-rate","Missing rate must remain unknown",["EUR","Brutto","Garage 9,00","Gesamt 9,00"],[g("parking","unknown",900)],900,900,true),
  one("07-package","Unsplit bundled service",["EUR","Zimmer mit Frühstück 125,00 brutto","MwSt. enthalten","Rechnung 125,00"],[g("package","unknown",12500)],12500,12500,true),
  one("08-payment","Card settlement excluded",["EUR","Brutto","Zimmer 81,00 7%","Gesamt 81,00","Kartenzahlung 81,00"],[g("accommodation","7 %",8100)],8100),
  one("09-deposit","Deposit and remaining balance excluded",["EUR","Gross","Room 145.00 7%","Invoice total 145.00","Deposit paid 50.00","Balance due 95.00"],[g("accommodation","7 %",14500)],14500),
  one("10-net-vat-gross","Explicit three-amount columns",[c("Leistung","Netto","USt","Brutto","Satz"),c("Zimmer","80,00","5,60","85,60","7%"),"Gesamt brutto 85,60 EUR"],[g("accommodation","7 %",8560,1,8000,560)],8560),
  one("11-reordered-columns","Gross before net and VAT",["EUR",c("Item","Gross","Net","VAT","Rate"),c("Room","53.50","50.00","3.50","7%"),"Invoice total 53.50"],[g("accommodation","7 %",5350,1,5000,350)],5350),
  one("12-unit-price-quantity","Unit price, quantity and extended gross",[c("Description","Unit price","Quantity","VAT","Total"),c("Room","62.00","3","7%","186.00"),c("Breakfast","9.00","2","19%","18.00"),"Invoice total 204.00 EUR"],[g("accommodation","7 %",18600),g("breakfast","19 %",1800)],20400),
  one("13-running-balance","Explicit running balance table",["Date Qty Item Tax Net Vat Total Balance","12.02.2025 1 Room 7% 50,00 3,50 53,50 53,50","12.02.2025 1 Parking 19% 10,00 1,90 11,90 65,40","60,00 5,40 65,40 65,40","Tax Net Vat Total","VAT 7% 50,00 3,50 53,50","VAT 19% 10,00 1,90 11,90","Total 60,00 5,40 65,40 EUR","Payment Method","VISA 65,40 EUR"],[g("accommodation","7 %",5350,1,5000,350),g("parking","19 %",1190,1,1000,190)],6540),
  one("14-description-wrap","Amount-only continuation",["EUR","Gross","Room","69.00 7%","Invoice total 69.00"],[g("accommodation","7 %",6900)],6900),
  {...one("15-multiple-pages","Repeated header, page subtotal, continuation",["EUR","Gross","Room 60.00 7%","Page subtotal 60.00"],[g("accommodation","7 %",12000,2),g("parking","19 %",600)],12600),pages:[["SYNTHETIC TEST INVOICE","EUR","Gross","Room 60.00 7%","Page subtotal 60.00"],["Gross","Room 60.00 7%","Parking 6.00 19%","Invoice total 126.00"]]},
  one("16-percentage-in-description","Discount percentage is not VAT",["Date Qty Item Tax Net Vat Total Balance","14.04.2025 1 Room 7% 100,00 7,00 107,00 107,00","14.04.2025 1 5% Added Discount 19% -1,00 -0,19 -1,19 105,81","99,00 6,81 105,81 105,81","Tax Net Vat Total","Total 99,00 6,81 105,81 EUR"],[g("accommodation","7 %",10700,1,10000,700),g("unknown","19 %",-119,1,-100,-19)],10581,10581,true),
  one("17-french","French descriptions and alternate rates",["EUR","Brutto","Chambre 88,00 10%","Petit déjeuner 12,00 10%","Stationnement 10,00 20%","Total 110,00"],[g("accommodation","10 %",8800),g("breakfast","10 %",1200),g("parking","20 %",1000)],11000),
  one("18-austrian","Alternate printed rates",["EUR","Brutto","Übernachtung 105,00 10%","Garage 12,00 20%","Ortstaxe 4,00 0%","Gesamt 121,00"],[g("accommodation","10 %",10500),g("parking","20 %",1200),g("city_tax","0 %",400)],12100),
  one("19-decimal-rate","Fractional printed rate",["EUR","Gross","Room 95.00 3.8%","Invoice total 95.00"],[g("accommodation","3.8 %",9500)],9500),
  one("20-no-printed-total","No total; never invent one",["EUR","Brutto","Zimmer 66,00 7%"],[g("accommodation","7 %",6600)],6600,null,true),
  one("21-net-only","Only net explicitly printed",["EUR","Netto","Zimmer 80,00 7%"],[g("accommodation","7 %",null,1,8000,null)],null,null,true),
  one("22-illegible-token","Unresolved OCR-like amount",["EUR","Gross","Room 70.00 7%","Breakfast 1O,OO 19%","Invoice total 80.00"],[g("accommodation","7 %",7000)],7000,8000,true),
  one("23-wrong-total","Printed total disagrees with line amounts",["EUR","Brutto","Zimmer 40,00 7%","Gesamt 45,00"],[g("accommodation","7 %",4000)],4000,4500),
  one("24-equal-amounts","Distinct identical net and gross occurrences",["EUR","Net | VAT | Gross","WLAN 4,00 0,00 4,00 0%","Invoice total 4,00"],[g("other","0 %",400,1,400,0)],400),
  one("25-thousands","Grouped thousands and decimals",["EUR","Brutto","Zimmer 1.234,56 7%","Gesamt 1.234,56"],[g("accommodation","7 %",123456)],123456),
  one("26-separate-tax-summary","Tax breakdown must not be added as service",["EUR","Brutto","Zimmer 107,00 7%","Frühstück 11,90 19%","Rechnung 118,90","Tax Net Vat Total","VAT 7% 100,00 7,00 107,00","VAT 19% 10,00 1,90 11,90"],[g("accommodation","7 %",10700),g("breakfast","19 %",1190)],11890),
  one("27-inline-mixed-language","Mixed-language statement",["EUR","Gross","Logis 92.00 7%","Breakfast beverages 3.00 19%","Kurtaxe 5.00 nicht steuerbar","Total 100.00"],[g("accommodation","7 %",9200),g("breakfast","19 %",300),g("city_tax","outside_scope",500)],10000),
  one("28-conflicting-legend","Conflicting definitions must abstain",["EUR","Brutto","Zimmer 77,00 A","A = 7%","A = 19%","Rechnung 77,00"],[g("accommodation","unknown",7700)],7700,7700,true),
  {...one("29-foreign-currency","Unsupported currency must not be treated as EUR",["USD","Gross","Room 100.00 7%","Invoice total 100.00"],[],null,null,true),unsupported:true},
  {...one("30-empty-text","No text layer (blank proxy, not an actual scanned image)",[],[],null,null,true),pages:[[]],unsupported:true},
  one("31-dated-quantity-euro","Dated quantity table, per-cell currency symbols and duplicate tax-summary total",[c("Datum","Beschreibung","E-Preis","Menge","Mwst.","Gesamt"),c("11.06.2025","Zimmer","65,00 €","2","7 %","130,00 €"),c("12.06.2025","Frühstück","15,00 €","2","19 %","30,00 €"),"Rechnungsbetrag inclusive Umsatzsteuer 160,00 €","Aufteilung der Netto- und Ust-Beträge: Netto Mwst. Brutto","Beträge mit 7 % Mwst. 121,50 € 8,50 € 130,00 €","Beträge mit 19 % Mwst. 25,21 € 4,79 € 30,00 €","Summen 146,71 € 13,29 € 160,00 €"],[g("accommodation","7 %",13000),g("breakfast","19 %",3000)],16000),
  one("32-net-unit-price","Explicit net extended amounts, no fabricated gross per category",[c("Item","Unit price","Quantity","VAT","Net amount"),c("Room","80.00","2","7%","160.00"),c("Breakfast","10.00","2","19%","20.00"),"Invoice gross 195.00 EUR"],[g("accommodation","7 %",null,1,16000),g("breakfast","19 %",null,1,2000)],null,19500,true),
  one("33-quantity-mismatch","Inconsistent multiplication must remain unresolved",["EUR","Description Unit price Quantity VAT Total","Room 60.00 2 7% 119.00","Invoice total 119.00"],[],null,11900,true),
  one("34-summary-conflict","Duplicate tax-summary total differs; never silently replace invoice total",["EUR","Brutto","Zimmer 75,00 7%","Rechnung 75,00","Tax Net Vat Total","VAT 7% 70,00 4,90 74,90","Total 70,00 4,90 74,90"],[g("accommodation","7 %",7500)],7500,7500,true)
];
