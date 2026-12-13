// diary.js – reine Funktionen für das Tagebuch (Spieleabende, Events, Turniere …).
// Kein Zugriff auf Anzeige oder Speicher.
//
// Ein Eintrag ist "modular": Pflicht sind nur Datum und Titel, alles andere ist optional.
//   {
//     id, user_id,
//     entry_date: '2026-12-13',          // Pflicht, Format JJJJ-MM-TT
//     title: 'Spieleabend, 3 Matches',   // Pflicht
//     kind: 'play',                      // Typ (siehe DIARY_KINDS), null = kein Typ
//     place: '',                         // Ort / Event, '' = keine Angabe
//     deck_id: null,                     // gespieltes Deck (kann später gelöscht sein)
//     deck_snapshot: null,               // eingefrorener Stand des Decks, siehe makeDeckSnapshot
//     source_id: null,                   // Kauf / Herkunft: verknüpfte Quelle (logic/sources.js),
//                                        // z. B. "Booster-Display vom 2.12."
//     matches: [{ result: 'win', opponent: 'Druid' }],
//     placement: '',                     // z. B. "3. von 16", '' = keine Angabe
//     note: '',
//     created_at, updated_at
//   }
//
// Deck-Stand ("Snapshot" = Momentaufnahme): Das Deck selbst bleibt immer aktuell und änderbar.
// Im Eintrag steht eine Kopie der Kartenliste von damals: { name, taken_at, cards }.
// So sieht man später, mit welcher Liste man an dem Tag gespielt hat.

import { normalizeDeckCards } from './decks.js';
import { cleanDate } from './sources.js';

// Grenzen für gespeicherte Daten (wie in der Online-Datenbank, supabase/005_diary.sql).
// Wer sie ändert, ändert beide Stellen.
export const MAX_DIARY_TITLE_LENGTH = 80;
export const MAX_DIARY_PLACE_LENGTH = 80;
export const MAX_DIARY_PLACEMENT_LENGTH = 40;
export const MAX_DIARY_NOTE_LENGTH = 4000;
export const MAX_DIARY_MATCHES = 30;
export const MAX_OPPONENT_LENGTH = 60;
const MAX_SNAPSHOT_NAME_LENGTH = 60;   // wie ein Deckname

// Typen eines Eintrags, in dieser Reihenfolge angezeigt. Jeder Typ hat eine eigene Farbe
// (CSS-Klasse "diary-kind-<typ>"). Neue Typen hier und in style.css ergänzen; die Datenbank
// prüft nur die Länge (supabase/006_diary_kind.sql), damit dafür kein SQL nötig ist.
export const DIARY_KINDS = ['play', 'event', 'purchase', 'trade', 'other'];
export const DIARY_KIND_LABELS = {
  play: 'Spielen',
  event: 'Event',
  purchase: 'Kauf',
  trade: 'Tausch',
  other: 'Sonstiges',
};

// Unbekannte Typen (z. B. aus einer neueren App-Version) gelten als "kein Typ"
export const normalizeKind = (kind) => (DIARY_KINDS.includes(kind) ? kind : null);

// Mögliche Ergebnisse eines Matches, in dieser Reihenfolge angezeigt
export const MATCH_RESULTS = ['win', 'loss', 'draw'];
export const MATCH_RESULT_LABELS = { win: 'Sieg', loss: 'Niederlage', draw: 'Unentschieden' };
export const MATCH_RESULT_SHORT = { win: 'S', loss: 'N', draw: 'U' };

// Zeichen zählen wie die Datenbank (char_length): [...text] zählt z. B. Emojis als ein Zeichen.
const length = (text) => [...text].length;
const cleanText = (value) => String(value ?? '').trim();
const cut = (text, max) => [...text].slice(0, max).join('');

// Bereinigt eine Match-Liste: nur gültige Ergebnisse, Gegner gekürzt.
// Wichtig für Daten von außen (Server, Backup, Freunde), die wir nicht selbst geprüft haben.
export function normalizeMatches(matches) {
  if (!Array.isArray(matches)) return [];
  return matches
    .filter((m) => MATCH_RESULTS.includes(m?.result))
    .map((m) => ({ result: m.result, opponent: cut(cleanText(m.opponent), MAX_OPPONENT_LENGTH) }))
    .slice(0, MAX_DIARY_MATCHES);
}

// Bereinigt einen Deck-Stand. Liefert { name, taken_at, cards } oder null (kein Stand).
export function normalizeSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null;
  const takenAt = Date.parse(snapshot.taken_at);
  return {
    name: cut(cleanText(snapshot.name), MAX_SNAPSHOT_NAME_LENGTH) || 'Deck',
    taken_at: Number.isNaN(takenAt) ? null : new Date(takenAt).toISOString(),
    cards: normalizeDeckCards(snapshot.cards),
  };
}

// Friert den aktuellen Stand eines Decks ein.
export function makeDeckSnapshot(deck, now) {
  return normalizeSnapshot({ name: deck.name, taken_at: now, cards: deck.cards });
}

// Prüft und bereinigt die Felder, die man selbst eingibt.
// Liefert { entry_date, title, kind, place, placement, note, matches }. Wirft einen Fehler mit
// verständlicher Meldung, wenn etwas nicht passt.
export function cleanDiaryFields(input) {
  const title = cleanText(input.title);
  const place = cleanText(input.place);
  const placement = cleanText(input.placement);
  const note = cleanText(input.note);

  const entryDate = cleanDate(input.entry_date);
  if (!entryDate) throw new Error('Bitte gib ein Datum an.');
  if (length(title) < 1 || length(title) > MAX_DIARY_TITLE_LENGTH) {
    throw new Error(`Der Titel muss 1 bis ${MAX_DIARY_TITLE_LENGTH} Zeichen lang sein.`);
  }
  if (length(place) > MAX_DIARY_PLACE_LENGTH) {
    throw new Error(`Ort / Event darf höchstens ${MAX_DIARY_PLACE_LENGTH} Zeichen lang sein.`);
  }
  if (length(placement) > MAX_DIARY_PLACEMENT_LENGTH) {
    throw new Error(`Die Platzierung darf höchstens ${MAX_DIARY_PLACEMENT_LENGTH} Zeichen lang sein.`);
  }
  if (length(note) > MAX_DIARY_NOTE_LENGTH) {
    throw new Error(`Die Notiz darf höchstens ${MAX_DIARY_NOTE_LENGTH} Zeichen lang sein.`);
  }
  const rawMatches = Array.isArray(input.matches) ? input.matches : [];
  if (rawMatches.length > MAX_DIARY_MATCHES) {
    throw new Error(`Höchstens ${MAX_DIARY_MATCHES} Matches pro Eintrag.`);
  }
  if (rawMatches.some((m) => length(cleanText(m?.opponent)) > MAX_OPPONENT_LENGTH)) {
    throw new Error(`Ein Gegner darf höchstens ${MAX_OPPONENT_LENGTH} Zeichen lang sein.`);
  }

  return {
    entry_date: entryDate, title, kind: normalizeKind(input.kind), place, placement, note,
    matches: normalizeMatches(rawMatches),
  };
}

// ===== Anzeigen und Zählen =====

// Bilanz der Matches: { win, loss, draw, total }
export function matchRecord(matches) {
  const record = { win: 0, loss: 0, draw: 0, total: 0 };
  for (const m of matches ?? []) {
    if (!MATCH_RESULTS.includes(m.result)) continue;
    record[m.result]++;
    record.total++;
  }
  return record;
}

// "2–1" (Siege–Niederlagen), mit Unentschieden "2–1–1". Ohne Matches ''.
export function recordText(matches) {
  const r = matchRecord(matches);
  if (r.total === 0) return '';
  return r.draw > 0 ? `${r.win}–${r.loss}–${r.draw}` : `${r.win}–${r.loss}`;
}

// Neueste zuerst: nach Datum, bei gleichem Datum der zuletzt angelegte oben.
export function sortDiary(entries) {
  return [...entries].sort((a, b) =>
    b.entry_date.localeCompare(a.entry_date) ||
    (b.created_at ?? '').localeCompare(a.created_at ?? '') ||
    a.id.localeCompare(b.id));
}

const MONTH_NAMES = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const WEEKDAY_SHORT = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

// "2026-12-13" → { day: 13, weekday: 'So', month: 'Dezember 2026', monthKey: '2026-12' }
// Ohne Zeitzone gerechnet (UTC), damit das Datum nie um einen Tag verrutscht.
export function dateParts(isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return {
    day,
    weekday: WEEKDAY_SHORT[date.getUTCDay()],
    month: `${MONTH_NAMES[month - 1]} ${year}`,
    monthKey: isoDate.slice(0, 7),
  };
}

const WEEKDAY_LONG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

// "2026-12-13" → "Sonntag, 13. Dezember 2026"
export function formatLongDate(isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number);
  const weekday = WEEKDAY_LONG[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return `${weekday}, ${day}. ${MONTH_NAMES[month - 1]} ${year}`;
}

// "2026-12-13" → "13.12.2026"
export function formatDate(isoDate) {
  const [year, month, day] = isoDate.split('-');
  return `${Number(day)}.${Number(month)}.${year}`;
}

// Heutiges Datum als "JJJJ-MM-TT" in der Zeitzone des Geräts (nicht UTC: abends um 23 Uhr
// soll noch "heute" gelten).
export function todayIso(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// Einträge nach Monat gruppiert, neueste zuerst: [{ monthKey, label, entries }]
export function groupByMonth(entries) {
  const groups = [];
  for (const entry of sortDiary(entries)) {
    const parts = dateParts(entry.entry_date);
    const last = groups[groups.length - 1];
    if (last?.monthKey === parts.monthKey) {
      last.entries.push(entry);
    } else {
      groups.push({ monthKey: parts.monthKey, label: parts.month, entries: [entry] });
    }
  }
  return groups;
}

// Kurze Zusatzinfos für die Liste, z. B. ["Spielwiese Köln", "Druid-Deck", "Platz 3. von 16"].
// Leere Angaben fehlen einfach. Die Bilanz (2–1) zeigt die Liste extra rechts.
export function entryMetaParts(entry) {
  const parts = [];
  if (entry.place) parts.push(entry.place);
  if (entry.deck_snapshot) parts.push(entry.deck_snapshot.name);
  if (entry.placement) parts.push(`Platz ${entry.placement}`);
  return parts;
}

// Unterschied zwischen zwei Kartenlisten (z. B. Deck-Stand damals → Deck heute).
// Gezählt pro Karte und Bereich. Liefert [{ card_id, section, delta }] (+ dazugekommen, − entfernt).
export function deckDiff(before, after) {
  const key = (c) => `${c.section}|${c.card_id}`;
  const counts = new Map();
  for (const c of before) counts.set(key(c), { card_id: c.card_id, section: c.section, delta: -c.quantity });
  for (const c of after) {
    const existing = counts.get(key(c)) ?? { card_id: c.card_id, section: c.section, delta: 0 };
    existing.delta += c.quantity;
    counts.set(key(c), existing);
  }
  return [...counts.values()].filter((d) => d.delta !== 0);
}
