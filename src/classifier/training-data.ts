import type { Category } from "../invoice/model";

// Handwritten synthetic training phrases. No monetary values or real invoices.
// This set is development data, not a blinded evaluation dataset.
export const trainingExamples: Record<Exclude<Category,"unknown">,readonly string[]> = {
  accommodation:["Zimmer","Übernachtung","Logis","Einzelzimmer","Doppelzimmer","Hotelzimmer","room","room rental","room rate","lodging","nightly lodging","accommodation fee","discount on room rate","overnight accommodation","chambre","hébergement"],
  breakfast:["Frühstück","Frühstücksbuffet","Frühstückspauschale","Frühstücksbetrag","Frühstück Kaffee","Frühstück Verpflegung","breakfast","breakfast buffet","breakfast beverages","breakfast meal","morning buffet","morning meal","petit déjeuner"],
  lunch:["Mittagessen","Mittagsmenü","Mittagsbuffet","lunch","lunch buffet","lunch menu","midday meal","déjeuner"],
  dinner:["Abendessen","Abendmenü","Abendbuffet","dinner","dinner buffet","evening meal","supper","dîner"],
  other_food:["Minibar","Restaurant Getränke","Bargetränke","Snack","Bier","room service food","bar beverages","restaurant meals","coffee at bar"],
  parking:["Parkplatz","Parkgebühr","Parkhaus","Tiefgarage","Garage","parking","parking fee","car park","vehicle parking","stationnement"],
  city_tax:["Kurtaxe","Ortstaxe","Bettensteuer","Tourismusabgabe","Beherbergungsabgabe","Touristensteuer","city tax levy","tourist tax","visitor tax","tourism levy","taxe de séjour"],
  package:["Zimmer mit Frühstück","Übernachtung inklusive Frühstück","Logis und Frühstück Paket","Übernachtung mit Halbpension","Hotelarrangement mit Verpflegung","room and breakfast package","bed and breakfast package","lodging including meals","room + evening meal bundle","chambre avec petit déjeuner","Zimmer Frühstück Pauschale","Hotelpaket inklusive Essen","Hotelangebot Übernachtung Verpflegung"],
  other:["WLAN Gebühr","Internetgebühr","Wi-Fi fee","internet connection","network access","service charge","Serviceleistung","Gebühr für Reinigung","laundry","telephone fee","spa treatment","fitness access"]
};
