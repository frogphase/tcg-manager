// tags.js – reine Hilfsfunktionen für eigene Schlagworte (Tags) pro Karte, z. B. "removal".
// Kein Zugriff auf Anzeige oder Speicher: Daten rein, Ergebnis raus.
//
// Ein Datensatz pro Nutzer und Karte: { id, user_id, card_id, tags: ["removal", "early"], … }
// Schlagworte gehören zur KARTE (card_id), nicht zu einem Druck oder Sammlungseintrag.
//
// Die Grenzen stehen auch in der Datenbank (supabase/004_card_tags.sql).
// Wer sie ändert, ändert beide Stellen.

import { compareText } from './sort.js';

export const MAX_TAG_LENGTH = 30;
export const MAX_TAGS_PER_CARD = 20;

// Favoriten: Eine Karte ist Favorit, wenn sie das besondere Schlagwort "★" hat.
// So laufen Online-Abgleich und Backup ohne neue Tabelle mit. Die Oberfläche zeigt "★"
// nicht als normales Schlagwort, sondern als Stern-Knopf. Es zählt zu den 20 Schlagworten mit.
export const FAVORITE_TAG = '★';

// Ist die Karte mit diesen Schlagworten ein Favorit?
export const isFavorite = (tags) => (tags ?? []).includes(FAVORITE_TAG);

// Die Schlagworte ohne den Stern (für die Anzeige als "#removal")
export const visibleTags = (tags) => (tags ?? []).filter((tag) => tag !== FAVORITE_TAG);

// Schlagworte mit (on = true) oder ohne (on = false) Stern
export function withFavorite(tags, on) {
  const rest = visibleTags(tags);
  return on ? [...rest, FAVORITE_TAG] : rest;
}

// Bringt ein Schlagwort in eine einheitliche Form: ohne Leerraum am Rand, Kleinbuchstaben,
// mehrere Leerzeichen zu einem. Kommas sind nicht erlaubt (sie trennen in der Suche Wörter).
// Liefert '' für ein leeres Schlagwort.
export function normalizeTag(text) {
  return String(text ?? '').replace(/,/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}

// Prüft eine Liste von Schlagworten: vereinheitlicht, ohne Leere und Doppelte, sortiert.
// Wirft einen Fehler mit deutscher Meldung, wenn ein Schlagwort zu lang ist oder es zu viele sind.
export function cleanTags(tags) {
  const unique = new Set();
  for (const tag of Array.isArray(tags) ? tags : []) {
    const normalized = normalizeTag(tag);
    if (!normalized) continue;
    // [...text].length zählt Zeichen wie die Datenbank (ein Emoji = 1 Zeichen)
    if ([...normalized].length > MAX_TAG_LENGTH) {
      throw new Error(`Ein Schlagwort darf höchstens ${MAX_TAG_LENGTH} Zeichen lang sein.`);
    }
    unique.add(normalized);
  }
  if (unique.size > MAX_TAGS_PER_CARD) {
    throw new Error(`Eine Karte kann höchstens ${MAX_TAGS_PER_CARD} Schlagworte haben.`);
  }
  return [...unique].sort(compareText);
}

// Map card_id → Liste der Schlagworte (nur Karten mit mindestens einem Schlagwort).
export function tagsByCard(rows) {
  const map = new Map();
  for (const row of rows) {
    if (row.deleted || !row.tags?.length) continue;
    map.set(row.card_id, [...(map.get(row.card_id) ?? []), ...row.tags]);
  }
  return map;
}

// Alle benutzten Schlagworte, die häufigsten zuerst (für Vorschläge beim Eingeben).
export function tagSuggestions(tagMap) {
  const counts = new Map();
  for (const tags of tagMap.values()) {
    for (const tag of visibleTags(tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1] || compareText(a[0], b[0]))
    .map(([tag]) => tag);
}
