// filter.js – reine Funktionen für die Kartensuche.
// Kein Zugriff auf Anzeige oder Speicher: Daten rein, Ergebnis raus.

import { compareText, sortByName, sortRarities, sortPrintings, sortFinishes, sortEntries } from './sort.js';
import { isFavorite } from './tags.js';

// Macht Text vergleichbar: Kleinbuchstaben, Akzente entfernt ("Brocéliande" → "broceliande", "Maelström" → "maelstrom").
// normalize('NFD') zerlegt z. B. "é" in "e" + Akzentzeichen, die Regex entfernt die Akzentzeichen.
export function normalizeText(text) {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

// Bereitet Karten und Drucke einmalig für die Suche auf.
// Ergebnis: eine nach Namen sortierte Liste von "Einträgen":
//   { card, printings: sortierte Drucke der Karte, searchName, searchText (Kartentext),
//     setCodes: Set mit allen Set-Codes, sets: [{ code, name }] }
export function buildSearchEntries(cards, printings) {
  // Drucke nach Karten-ID gruppieren
  const printingsByCard = new Map();
  for (const printing of printings) {
    if (!printingsByCard.has(printing.card_id)) printingsByCard.set(printing.card_id, []);
    printingsByCard.get(printing.card_id).push(printing);
  }

  const entries = cards.map((card) => {
    const cardPrintings = sortPrintings(printingsByCard.get(card.id) ?? []);

    // Sets der Karte ohne Doppelte (eine Karte hat oft mehrere Drucke im selben Set)
    const setMap = new Map();
    cardPrintings.forEach((p) => {
      if (p.set_code) setMap.set(p.set_code, p.set_name ?? p.set_code);
    });
    const sets = [...setMap]
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => compareText(a.code, b.code)); // Set-Code = zeitliche Reihenfolge

    return {
      card,
      printings: cardPrintings,
      searchName: normalizeText(card.name),
      searchText: buildSearchText(card),
      setCodes: new Set(setMap.keys()),
      sets,
    };
  });

  return sortByName(entries, (entry) => entry.card.name);
}

// Durchsuchbarer Kartentext: Regeltext, Keywords, Untertypen und Typ, bei doppelseitigen
// Karten auch von der Rückseite. Einmal vorbereitet, damit die Suche beim Tippen schnell bleibt.
function buildSearchText(card) {
  const parts = [];
  for (const side of [card, card.back]) {
    if (!side) continue;
    parts.push(side.rules, side.type, ...(side.keywords ?? []), ...(side.subtypes ?? []));
  }
  // Nur Text übernehmen (falls die API einmal etwas anderes liefert); " | " trennt die Teile,
  // damit ein Suchbegriff nicht über zwei Teile hinweg passt
  return normalizeText(parts.filter((part) => typeof part === 'string' && part).join(' | '));
}

// Ermittelt aus den Daten, welche Sets, Seltenheiten, Elemente, Kartenarten, Typen und Finishes es gibt.
export function getFilterOptions(entries) {
  const sets = new Map();
  const rarities = new Set();
  const elements = new Set();
  const categories = new Set();
  const types = new Set();
  const finishes = new Set();

  for (const entry of entries) {
    entry.printings.forEach((printing) => {
      if (printing.finish) finishes.add(printing.finish);
    });
    entry.sets.forEach((set) => sets.set(set.code, set.name));
    if (entry.card.rarity) rarities.add(entry.card.rarity);
    if (entry.card.category) categories.add(entry.card.category);
    if (entry.card.type) types.add(entry.card.type);
    entry.card.elements.forEach((element) => elements.add(element));
  }

  return {
    sets: [...sets]
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => compareText(a.code, b.code)),
    rarities: sortRarities(rarities),
    elements: [...elements].sort(compareText),
    categories: [...categories].sort(compareText),   // Kartenart: Avatar, Site, Spell …
    types: [...types].sort(compareText),             // Typ: Minion, Magic, Aura, Artifact, Site, Avatar
    finishes: sortFinishes(finishes),                // Standard, Foil, Rainbow
  };
}

// Filtert die Einträge. Leere Kriterien ('' oder undefined) bedeuten "alle".
//   criteria = { query, search, text, setCode, rarity, element, category, type, tagsByCard, favoritesOnly }
//   setCode, rarity, element, category, type: ein Wert oder eine Liste von Werten.
//            Bei einer Liste reicht es, wenn einer davon passt (z. B. Fire oder Water).
//   query  = Teil des Kartennamens
//   search = gemeinsames Suchfeld: Wörter, die alle im Namen, im Kartentext oder in den
//            Schlagworten vorkommen müssen (Reihenfolge der Treffer: siehe searchEntries)
//   text  = Wörter aus dem Kartentext, getrennt durch Leerzeichen oder Komma; jedes Wort muss
//           vorkommen, egal in welcher Reihenfolge (z. B. "minion submerge" oder "submerge, water").
//           Gesucht wird auch in den eigenen Schlagworten der Karte.
//   tagsByCard = Map card_id → eigene Schlagworte (optional)
//   favoritesOnly = true → nur Karten mit Stern (Schlagwort FAVORITE_TAG, braucht tagsByCard)
export function filterEntries(entries, criteria) {
  const query = normalizeText(criteria.query ?? '');
  const words = splitSearchWords(criteria.text);
  const searchWords = splitSearchWords(criteria.search);
  const { tagsByCard } = criteria;
  const setCodes = toList(criteria.setCode);
  const rarities = toList(criteria.rarity);
  const elements = toList(criteria.element);
  const categories = toList(criteria.category);
  const types = toList(criteria.type);
  const favoritesOnly = criteria.favoritesOnly === true;
  // Kartentext plus eigene Schlagworte, in die bei der Suche geschaut wird
  const textOf = (entry) => {
    const tags = tagsByCard?.get(entry.card.id);
    return tags?.length ? `${entry.searchText} | ${normalizeText(tags.join(' | '))}` : entry.searchText;
  };

  return entries.filter((entry) =>
    (!query || entry.searchName.includes(query)) &&
    (words.length === 0 || words.every((word) => textOf(entry).includes(word))) &&
    (searchWords.length === 0 ||
      searchWords.every((word) => entry.searchName.includes(word) || textOf(entry).includes(word))) &&
    (setCodes.length === 0 || setCodes.some((code) => entry.setCodes.has(code))) &&
    (rarities.length === 0 || rarities.includes(entry.card.rarity)) &&
    (elements.length === 0 || elements.some((element) => entry.card.elements.includes(element))) &&
    (categories.length === 0 || categories.includes(entry.card.category)) &&
    (types.length === 0 || types.includes(entry.card.type)) &&
    (!favoritesOnly || isFavorite(tagsByCard?.get(entry.card.id)))
  );
}

// Ein Kriterium als Liste: '' / undefined → [], 'Fire' → ['Fire'], ['Fire','Water'] bleibt
function toList(value) {
  if (Array.isArray(value)) return value.filter((v) => v !== '' && v != null);
  return value ? [value] : [];
}

// Suchtext in einzelne Wörter zerlegen (getrennt durch Leerzeichen oder Komma)
function splitSearchWords(text) {
  return normalizeText(text ?? '').split(/[\s,]+/).filter(Boolean);
}

// Wie filterEntries, aber für das gemeinsame Suchfeld (criteria.search):
// Karten, deren NAME alle Suchwörter enthält, kommen zuerst. Danach die Karten, die nur
// über Kartentext oder Schlagworte gefunden wurden. Innerhalb beider Gruppen wird nach
// criteria.sort sortiert ({ key, priceOf, ownedOf }, siehe sortEntries in sort.js),
// ohne Angabe bleibt die bisherige Reihenfolge (nach Name).
// Rückgabe: { results, nameCount } – nameCount = wie viele der results über den Namen passen.
// Ohne Suchwörter ist nameCount = results.length (keine Trennung nötig).
export function searchEntries(entries, criteria) {
  const sort = (list) => (criteria.sort ? sortEntries(list, criteria.sort.key, criteria.sort) : list);
  const results = filterEntries(entries, criteria);
  const words = splitSearchWords(criteria.search);
  if (words.length === 0) return { results: sort(results), nameCount: results.length };

  const byName = [];
  const byText = [];
  for (const entry of results) {
    (words.every((word) => entry.searchName.includes(word)) ? byName : byText).push(entry);
  }
  return { results: [...sort(byName), ...sort(byText)], nameCount: byName.length };
}
