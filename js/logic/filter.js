// filter.js – reine Funktionen für die Kartensuche.
// Kein Zugriff auf Anzeige oder Speicher: Daten rein, Ergebnis raus.

import { compareText, sortByName, sortRarities } from './sort.js';

// Macht Text vergleichbar: Kleinbuchstaben, Akzente entfernt ("Brocéliande" → "broceliande", "Maelström" → "maelstrom").
// normalize('NFD') zerlegt z. B. "é" in "e" + Akzentzeichen, die Regex entfernt die Akzentzeichen.
export function normalizeText(text) {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

// Bereitet Karten und Drucke einmalig für die Suche auf.
// Ergebnis: eine nach Namen sortierte Liste von "Einträgen":
//   { card, searchName, setCodes: Set mit allen Set-Codes, sets: [{ code, name }] }
export function buildSearchEntries(cards, printings) {
  // Drucke nach Karten-ID gruppieren, um die Sets jeder Karte zu kennen
  const setsByCard = new Map();
  for (const printing of printings) {
    if (!printing.set_code) continue;
    if (!setsByCard.has(printing.card_id)) setsByCard.set(printing.card_id, new Map());
    setsByCard.get(printing.card_id).set(printing.set_code, printing.set_name ?? printing.set_code);
  }

  const entries = cards.map((card) => {
    const setMap = setsByCard.get(card.id) ?? new Map();
    const sets = [...setMap]
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => compareText(a.code, b.code)); // Set-Code = zeitliche Reihenfolge
    return {
      card,
      searchName: normalizeText(card.name),
      setCodes: new Set(setMap.keys()),
      sets,
    };
  });

  return sortByName(entries, (entry) => entry.card.name);
}

// Ermittelt aus den Daten, welche Sets, Seltenheiten und Elemente es gibt.
export function getFilterOptions(entries) {
  const sets = new Map();
  const rarities = new Set();
  const elements = new Set();

  for (const entry of entries) {
    entry.sets.forEach((set) => sets.set(set.code, set.name));
    if (entry.card.rarity) rarities.add(entry.card.rarity);
    entry.card.elements.forEach((element) => elements.add(element));
  }

  return {
    sets: [...sets]
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => compareText(a.code, b.code)),
    rarities: sortRarities(rarities),
    elements: [...elements].sort(compareText),
  };
}

// Filtert die Einträge. Leere Kriterien ('' oder undefined) bedeuten "alle".
//   criteria = { query, setCode, rarity, element }
export function filterEntries(entries, criteria) {
  const query = normalizeText(criteria.query ?? '');
  const { setCode, rarity, element } = criteria;

  return entries.filter((entry) =>
    (!query || entry.searchName.includes(query)) &&
    (!setCode || entry.setCodes.has(setCode)) &&
    (!rarity || entry.card.rarity === rarity) &&
    (!element || entry.card.elements.includes(element))
  );
}
