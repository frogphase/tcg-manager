// quickAdd.js – reine Funktionen für die Schnellerfassung (Reiter "Erfassen" in der Suche).
// Kein Zugriff auf Anzeige oder Speicher: Daten rein, Ergebnis raus.

import { normalizeText } from './filter.js';

// Höchste Menge, die man vorne ins Eingabefeld schreiben kann ("3 pathf" → 3 Stück)
export const MAX_INPUT_QUANTITY = 99;

// Zerlegt einen Namen oder eine Eingabe in Wörter ("Erik's Curiosa" → ["erik", "s", "curiosa"]).
// text muss schon normalisiert sein (Kleinbuchstaben, ohne Akzente).
const splitWords = (text) => text.split(/[^a-z0-9]+/).filter(Boolean);

// Liest eine Menge am Anfang der Eingabe:
//   "pathf"     → { quantity: 1, query: "pathf" }
//   "3 pathf"   → { quantity: 3, query: "pathf" }
//   "3x pathf"  → { quantity: 3, query: "pathf" }   (auch "3 x pathf")
// Ausnahme: Beginnt ein Kartenname mit der ganzen Eingabe ("13 tre" → "13 Treasures of Britain"),
// gehört die Zahl zum Namen und ist keine Menge.
//   entries = Einträge aus buildSearchEntries() (mit searchName)
export function parseQuickInput(text, entries) {
  const whole = normalizeText(text);
  const match = whole.match(/^(\d{1,2})\s*x?\s+(.+)$/);
  if (!match) return { quantity: 1, query: whole };

  const quantity = Number(match[1]);
  const isPartOfName = entries.some((entry) => entry.searchName.startsWith(whole));
  if (isPartOfName || quantity < 1 || quantity > MAX_INPUT_QUANTITY) {
    return { quantity: 1, query: whole };
  }
  return { quantity, query: match[2].trim() };
}

// Wie gut passt ein Name zur Suche? Kleinere Zahl = besser, null = passt nicht.
//   0: Name beginnt mit der Suche             ("path" → "Pathfinder")
//   1: ein Wort im Namen beginnt damit        ("bolt" → "Lightning Bolt")
//   2: die Suche steht irgendwo im Namen      ("finder" → "Pathfinder")
//   3: jedes Suchwort ist der Anfang eines Wortes im Namen, in dieser Reihenfolge
//                                             ("lig bo" → "Lightning Bolt")
export function matchScore(searchName, query) {
  if (searchName.startsWith(query)) return 0;
  const nameWords = splitWords(searchName);
  if (nameWords.some((word) => word.startsWith(query))) return 1;
  if (searchName.includes(query)) return 2;

  const queryWords = splitWords(query);
  if (queryWords.length < 2) return null;
  let position = 0;
  for (const queryWord of queryWords) {
    while (position < nameWords.length && !nameWords[position].startsWith(queryWord)) position++;
    if (position === nameWords.length) return null;
    position++;
  }
  return 3;
}

// Drucke einer Karte, die zu Set und Finish passen (in der Reihenfolge von sortPrintings).
// Leeres setCode bzw. finish ('' oder undefined) bedeutet "alle".
export function matchingPrintings(entry, setCode, finish) {
  return entry.printings.filter((printing) =>
    (!setCode || printing.set_code === setCode) &&
    (!finish || printing.finish === finish)
  );
}

// Sucht die Treffer für die Schnellerfassung.
//   entries  = Einträge aus buildSearchEntries() (schon nach Namen sortiert)
//   query    = normalisierte Suche (aus parseQuickInput)
//   options  = { setCode, finish, limit }
// Liefert [{ entry, printings }] – nur Karten, die es in Set und Finish gibt,
// die besten Treffer zuerst, bei Gleichstand alphabetisch.
export function findQuickMatches(entries, query, { setCode, finish, limit = 12 } = {}) {
  if (!query) return [];

  const scored = [];
  for (const entry of entries) {
    const score = matchScore(entry.searchName, query);
    if (score === null) continue;
    const printings = matchingPrintings(entry, setCode, finish);
    if (printings.length === 0) continue;
    scored.push({ entry, printings, score });
  }

  // sort() ist stabil: Bei gleicher Punktzahl bleibt die alphabetische Reihenfolge der entries
  scored.sort((a, b) => a.score - b.score);
  return scored.slice(0, limit).map(({ entry, printings }) => ({ entry, printings }));
}
