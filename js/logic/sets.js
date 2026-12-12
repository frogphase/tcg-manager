// sets.js – reine Funktionen rund um Sets: Fortschritt, Karten eines Sets, Sammelordner-Seiten.
// Kein Zugriff auf Anzeige oder Speicher: Daten rein, Ergebnis raus.
//
// "Habe ich" heißt hier: mindestens ein Druck der Karte AUS DIESEM SET ist in der Sammlung,
// egal welches Finish (Standard, Foil …) oder welche Variante.

import { compareText, compareRarity, compareElements } from './sort.js';
import { countOwned } from './stats.js';

// Alle Sets aus den Einträgen (aus buildSearchEntries), nach Set-Code sortiert (= zeitlich).
// Liefert [{ code, name }].
export function listSets(entries) {
  const sets = new Map();
  entries.forEach((entry) => entry.sets.forEach((set) => sets.set(set.code, set.name)));
  return [...sets]
    .map(([code, name]) => ({ code, name }))
    .sort((a, b) => compareText(a.code, b.code));
}

// Karten eines Sets. Für jede Karte, die mindestens einen Druck in diesem Set hat:
//   { card, printings: nur die Drucke dieses Sets (sortiert), sets: [{ code, name }] }
// Das Format passt zu den Einträgen aus buildSearchEntries, damit renderCardItem() es anzeigen kann.
// Reihenfolge: wie die Einträge (nach Name).
export function cardsOfSet(entries, setCode) {
  const result = [];
  for (const entry of entries) {
    const printings = entry.printings.filter((p) => p.set_code === setCode);
    if (printings.length > 0) {
      result.push({
        card: entry.card,
        printings,
        sets: entry.sets.filter((set) => set.code === setCode),
      });
    }
  }
  return result;
}

// Wie viele Exemplare dieser Karte besitze ich in diesem Set (über alle Drucke des Sets)?
export function ownedInSet(setCard, quantities) {
  return countOwned(setCard.printings, quantities);
}

// Fortschritt eines Sets, aufgeschlüsselt nach Seltenheit.
//   setCards = Ergebnis von cardsOfSet()
// Liefert { total, owned, rarities: [{ rarity, total, owned }] }.
// rarity ist null bei Karten ohne Seltenheit (Avatare, manche Spielmarken); sie stehen am Ende.
export function progressOfSet(setCards, quantities) {
  const byRarity = new Map();
  let owned = 0;
  for (const setCard of setCards) {
    const rarity = setCard.card.rarity ?? null;
    if (!byRarity.has(rarity)) byRarity.set(rarity, { rarity, total: 0, owned: 0 });
    const group = byRarity.get(rarity);
    group.total++;
    if (ownedInSet(setCard, quantities) > 0) {
      group.owned++;
      owned++;
    }
  }
  const rarities = [...byRarity.values()].sort((a, b) => compareRarity(a.rarity, b.rarity));
  return { total: setCards.length, owned, rarities };
}

// Fortschritt aller Sets. Liefert [{ code, name, total, owned, rarities }], nach Set-Code sortiert.
export function setProgress(entries, quantities) {
  return listSets(entries).map((set) => ({
    ...set,
    ...progressOfSet(cardsOfSet(entries, set.code), quantities),
  }));
}

// Prozent für die Anzeige, abgerundet (99,6 % soll nicht als "100 %" erscheinen).
export function percent(owned, total) {
  return total > 0 ? Math.floor((owned / total) * 100) : 0;
}

// Welcher Druck soll im Sammelordner-Fach zu sehen sein?
// Besitze ich die Karte: mein Druck (der erste in der Sortierung, also bevorzugt Standard).
// Sonst: der erste Druck des Sets (meist Standard aus dem Booster).
// Drucke mit Bild werden jeweils vorgezogen.
export function displayPrinting(setCard, quantities) {
  const owned = setCard.printings.filter((p) => (quantities.get(p.id) ?? 0) > 0);
  const candidates = owned.length > 0 ? owned : setCard.printings;
  return candidates.find((p) => p.image) ?? candidates[0] ?? null;
}

// Filtert die Karten eines Sets.
//   criteria = { show: 'all' | 'missing' | 'owned', rarity: '' (alle) | Seltenheit | 'none' (ohne) }
export function filterSetCards(setCards, quantities, criteria) {
  const { show = 'all', rarity = '' } = criteria;
  return setCards.filter((setCard) => {
    const isOwned = ownedInSet(setCard, quantities) > 0;
    if (show === 'missing' && isOwned) return false;
    if (show === 'owned' && !isOwned) return false;
    if (rarity === 'none') return !setCard.card.rarity;
    return !rarity || setCard.card.rarity === rarity;
  });
}

// Sortiert die Karten eines Sets. Liefert eine neue Liste.
//   mode = 'name' | 'rarity' (häufig → selten, dann Name) | 'element' (dann Name)
export function sortSetCards(setCards, mode) {
  const byName = (a, b) => compareText(a.card.name, b.card.name);
  const compare = {
    name: byName,
    rarity: (a, b) => compareRarity(a.card.rarity, b.card.rarity) || byName(a, b),
    element: (a, b) => compareElements(a.card.elements, b.card.elements) || byName(a, b),
  }[mode] ?? byName;
  return [...setCards].sort(compare);
}

// Eine Seite aus einer Liste (Sammelordner).
//   page = gewünschte Seite ab 0; wird in den gültigen Bereich geholt
// Liefert { items, page, pageCount } (pageCount mindestens 1, auch bei leerer Liste).
export function pageOf(items, page, pageSize) {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.min(Math.max(0, Math.trunc(page) || 0), pageCount - 1);
  const start = safePage * pageSize;
  return { items: items.slice(start, start + pageSize), page: safePage, pageCount };
}
