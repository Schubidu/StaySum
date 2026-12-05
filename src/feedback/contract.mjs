// Frozen public vocabulary for schema 1. Never dynamically extend it from invoices.
const vocabulary = new Set("zimmer logis übernachtung einzelzimmer doppelzimmer hotelzimmer room lodging accommodation overnight stay night rate rental discount chambre hébergement frühstück frühstücksbuffet frühstückspauschale frühstücksbetrag speisen getränke kaffee breakfast buffet meal morning food beverages petit déjeuner mittagessen mittagsmenü mittagsbuffet lunch midday abendessen abendmenü abendbuffet dinner evening supper dîner minibar restaurant bar snack bier coffee parkplatz parkgebühr parkhaus tiefgarage garage parking car vehicle stationnement kurtaxe ortstaxe bettensteuer tourismusabgabe beherbergungsabgabe touristensteuer city tourist tourism visitor tax levy taxe séjour arrangement pauschale hotelarrangement hotelpaket hotelangebot übernachtung halbpension package bundle bed meals inklusive including mit und and with wlan internet wifi wi fi access connection service serviceleistung gebühr reinigung laundry telephone spa fitness business standard frühstückspaket".split(" "));
const categories = new Set("accommodation breakfast lunch dinner other_food parking city_tax package other".split(" "));
export const modelVersion="ngram-v6";
export const maxExamples=10;
export const maxBytes=4096;
export const previewOrigin="https://feat-browser-poc-staysum.schult.workers.dev";
export const uploadUrl="https://staysum-training-poc.schult.workers.dev/v1/contributions";
function record(v,keys) {
  return v!==null&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
}
export function publicTokens(text) {
  const tokens=(text.normalize("NFC").toLowerCase().match(/\p{L}+/gu)??[]).filter(w=>vocabulary.has(w));
  return tokens.length>0&&tokens.length<=6?tokens:[];
}
export function validExample(x) {
  return record(x,["tokens","category"])&&Array.isArray(x.tokens)&&x.tokens.length>0&&x.tokens.length<=6&&x.tokens.every(w=>typeof w==="string"&&vocabulary.has(w))&&categories.has(x.category);
}
export function validateContribution(value) {
  return record(value,["schema","model","examples"])&&value.schema===1&&value.model===modelVersion&&Array.isArray(value.examples)&&value.examples.length>0&&value.examples.length<=maxExamples&&value.examples.every(validExample);
}
export function canonicalExample(x) {
  return JSON.stringify({schema:1,model:modelVersion,tokens:x.tokens,category:x.category});
}
