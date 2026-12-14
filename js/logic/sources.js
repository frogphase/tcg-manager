// sources.js – reine Funktionen für Quellen (woher Karten in meiner Sammlung stammen).
// Kein Zugriff auf Anzeige oder Speicher.
//
// Eine Quelle ist ein konkretes Ereignis, bei dem Karten zu mir kamen, z. B.
//   { kind: 'Booster-Display', set_code: '…', name: 'Display vom 2.12.', acquired_on: '2026-12-02', note: '' }
// kind (Art) ist freier Text, damit neue Arten (Tausch, Geschenk …) ohne Code-Änderung gehen.
// set_code ist optional (z. B. bei einem Tausch gibt es kein Set).
// Ein Sammlungseintrag verweist über source_id auf seine Quelle (null = Herkunft unbekannt).

import { MAX_QUANTITY } from './sync.js';

// Grenzen für gespeicherte Daten (wie in der Online-Datenbank, supabase/003_sources.sql)
export const MAX_SOURCE_KIND_LENGTH = 40;
export const MAX_SOURCE_NAME_LENGTH = 60;
export const MAX_SOURCE_NOTE_LENGTH = 1000;
export const MAX_SET_CODE_LENGTH = 100;

// Zeichen zählen wie die Datenbank (char_length): [...text] zählt z. B. Emojis als ein Zeichen.
const length = (text) => [...text].length;

// Text bereinigen: Leerzeichen am Rand weg, nie undefined/null.
const cleanText = (value) => String(value ?? '').trim();

// Prüft ein Datum im Format JJJJ-MM-TT (wie es <input type="date"> liefert).
// Liefert das Datum oder null (kein Datum). Wirft einen Fehler bei einem ungültigen Datum.
export function cleanDate(value) {
  const text = cleanText(value);
  if (text === '') return null;
  // Date.parse allein reicht nicht: "2026-02-31" würde still zum 3. März.
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const date = match ? new Date(Date.UTC(+match[1], +match[2] - 1, +match[3])) : null;
  if (!date || date.toISOString().slice(0, 10) !== text) {
    throw new Error('Das Datum ist ungültig.');
  }
  return text;
}

// Prüft und bereinigt die Felder einer Quelle, die man selbst eingibt.
// Liefert { kind, set_code, name, acquired_on, note }. Wirft einen Fehler mit
// verständlicher Meldung, wenn etwas nicht passt.
export function cleanSourceFields(input) {
  const kind = cleanText(input.kind);
  const name = cleanText(input.name);
  const setCode = cleanText(input.set_code);
  const note = cleanText(input.note);

  if (length(kind) < 1 || length(kind) > MAX_SOURCE_KIND_LENGTH) {
    throw new Error(`Die Art muss 1 bis ${MAX_SOURCE_KIND_LENGTH} Zeichen lang sein.`);
  }
  if (length(name) < 1 || length(name) > MAX_SOURCE_NAME_LENGTH) {
    throw new Error(`Der Name muss 1 bis ${MAX_SOURCE_NAME_LENGTH} Zeichen lang sein.`);
  }
  if (length(setCode) > MAX_SET_CODE_LENGTH) {
    throw new Error('Das Set ist ungültig.');
  }
  if (length(note) > MAX_SOURCE_NOTE_LENGTH) {
    throw new Error(`Die Notiz darf höchstens ${MAX_SOURCE_NOTE_LENGTH} Zeichen lang sein.`);
  }

  return {
    kind,
    set_code: setCode === '' ? null : setCode,
    name,
    acquired_on: cleanDate(input.acquired_on),
    note,
  };
}

// ===== Anzeigen und Zählen =====

// Wie viele Exemplare stammen aus welcher Quelle? Map source_id → Anzahl.
// Karten ohne Herkunft zählen unter dem Schlüssel null.
export function copiesBySource(collectionEntries) {
  const copies = new Map();
  for (const entry of collectionEntries) {
    const key = entry.source_id ?? null;
    copies.set(key, (copies.get(key) ?? 0) + entry.quantity);
  }
  return copies;
}

// Alle schon benutzten Arten, alphabetisch und ohne Doppelte (Vorschläge beim Eingeben).
// "tausch" und "Tausch" gelten als gleich; es bleibt die zuerst gefundene Schreibweise.
export function kindSuggestions(sources) {
  const byLower = new Map();
  for (const source of sources) {
    const lower = source.kind.toLocaleLowerCase('de');
    if (!byLower.has(lower)) byLower.set(lower, source.kind);
  }
  return [...byLower.values()].sort((a, b) => a.localeCompare(b, 'de'));
}

// Quellen sortieren: neueste zuerst (nach Datum, ohne Datum nach Anlegezeit), dann nach Name.
export function sortSources(sources) {
  const time = (source) => source.acquired_on ?? source.created_at.slice(0, 10);
  return [...sources].sort((a, b) =>
    time(b).localeCompare(time(a)) || a.name.localeCompare(b.name, 'de'));
}

// Datum "2026-12-02" → "2.12.2026" (ohne Zeitzonen-Umweg über Date)
export function formatSourceDate(isoDate) {
  if (!isoDate) return '';
  const [year, month, day] = isoDate.split('-');
  return `${Number(day)}.${Number(month)}.${year}`;
}

// ===== Anzahl ändern: aus welcher Quelle? =====

// Reihenfolge beim Wegnehmen ohne bestimmte Quelle (Minus-Regel, mit Philipp abgesprochen):
// zuerst Exemplare ohne Herkunft, dann das zuletzt hinzugefügte (neuester Eintrag zuerst).
export function removalOrder(entries) {
  return [...entries].sort((a, b) =>
    (a.source_id ? 1 : 0) - (b.source_id ? 1 : 0) || b.created_at.localeCompare(a.created_at));
}

// Plant eine Änderung der Anzahl eines Drucks.
//   entries  = nicht gelöschte Sammlungseinträge EINES Drucks (eines Nutzers)
//   delta    = z. B. +1 oder -3
//   sourceId = undefined: automatisch (Plus → "Herkunft unbekannt", Minus → removalOrder)
//              null oder ID: genau diese Herkunft
// Liefert die neuen Anzahlen: [{ source_id, quantity }] (quantity 0 = Eintrag löschen).
export function planQuantityChange(entries, delta, sourceId = undefined) {
  const quantityOf = (id) => entries.find((e) => (e.source_id ?? null) === id)?.quantity ?? 0;

  if (delta > 0 || sourceId !== undefined) {
    const target = sourceId ?? null;
    const current = quantityOf(target);
    const quantity = Math.min(MAX_QUANTITY, Math.max(0, current + delta));
    return quantity === current ? [] : [{ source_id: target, quantity }];
  }

  const changes = [];
  let left = -delta;
  for (const entry of removalOrder(entries)) {
    if (left <= 0) break;
    const take = Math.min(left, entry.quantity);
    changes.push({ source_id: entry.source_id ?? null, quantity: entry.quantity - take });
    left -= take;
  }
  return changes;
}

// ===== Filter "Herkunft" in der Sammlung =====
// Ein Filter ist ein Text, damit er in eine Auswahlliste passt:
//   ''                     alle
//   'unknown'              Herkunft unbekannt
//   'source:<ID>'          eine bestimmte Quelle
//   'group:<Art>|<Set>'    alle Quellen dieser Art (und dieses Sets, leer = ohne Set)

// Gruppen "Art + Set" aus den Quellen: [{ kind, set_code, count }], sortiert
export function sourceGroups(sources) {
  const groups = new Map();
  for (const source of sources) {
    const key = `${source.kind}|${source.set_code ?? ''}`;
    const group = groups.get(key) ?? { kind: source.kind, set_code: source.set_code ?? null, count: 0 };
    group.count += 1;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) =>
    a.kind.localeCompare(b.kind, 'de') || (a.set_code ?? '').localeCompare(b.set_code ?? ''));
}

export const groupFilterValue = (group) => `group:${group.kind}|${group.set_code ?? ''}`;

// Nur die Sammlungseinträge, die zum Filter passen.
export function filterBySource(collectionEntries, filter, sources) {
  if (!filter) return collectionEntries;
  if (filter === 'unknown') return collectionEntries.filter((e) => !e.source_id);
  if (filter.startsWith('source:')) {
    const id = filter.slice('source:'.length);
    return collectionEntries.filter((e) => e.source_id === id);
  }
  if (filter.startsWith('group:')) {
    const ids = new Set(sources
      .filter((source) => groupFilterValue(source) === filter)
      .map((source) => source.id));
    return collectionEntries.filter((e) => ids.has(e.source_id));
  }
  return collectionEntries;
}

// Welche konkrete Herkunft gehört zum Filter? undefined = keine eindeutige (alle oder Gruppe),
// null = Herkunft unbekannt, sonst die Quellen-ID. −/+ in der Liste ändern dann genau diese.
export function filterSourceId(filter) {
  if (filter === 'unknown') return null;
  if (filter?.startsWith('source:')) return filter.slice('source:'.length);
  return undefined;
}

// ===== Sammelzuordnung =====

// Plan: alle Karten ohne Herkunft, deren Druck in printingIds liegt, der Quelle sourceId zuordnen.
//   entries     = nicht gelöschte Sammlungseinträge EINES Nutzers
//   printingIds = Set der Druck-IDs (z. B. alle Drucke eines Sets)
// Gibt es für einen Druck schon einen Eintrag mit dieser Quelle, werden die Anzahlen
// zusammengelegt (ein Eintrag pro Druck und Quelle).
// Liefert { put: [geänderte Einträge], remove: [Einträge, die wegfallen], copies: Anzahl Exemplare }.
// Die Einträge in put/remove sind Kopien; markChanged usw. erledigt storage.js.
export function planAssignUnknown(entries, printingIds, sourceId) {
  const targets = new Map(entries
    .filter((e) => e.source_id === sourceId)
    .map((e) => [e.printing_id, e]));
  const put = [];
  const remove = [];
  let copies = 0;

  for (const entry of entries) {
    if (entry.source_id || !printingIds.has(entry.printing_id)) continue;
    copies += entry.quantity;
    const target = targets.get(entry.printing_id);
    if (target) {
      put.push({ ...target, quantity: Math.min(MAX_QUANTITY, target.quantity + entry.quantity) });
      remove.push(entry);
    } else {
      put.push({ ...entry, source_id: sourceId });
    }
  }
  return { put, remove, copies };
}

// ===== Quelle fällt weg =====

// Plan: Karten aus weggefallenen Quellen bekommen "Herkunft unbekannt".
//   entries = nicht gelöschte Sammlungseinträge EINES Nutzers
//   isGone  = Funktion source_id → true, wenn diese Quelle wegfällt
// Gibt es für einen Druck schon einen Eintrag "unbekannt", werden die Anzahlen dort
// dazugezählt. Sonst gäbe es zwei Einträge mit gleichem Druck und gleicher Herkunft, und der
// Abgleich hielte sie für Doppelte von zwei Geräten (er behält nur die größere Anzahl).
// Liefert { put: [geänderte Einträge], remove: [Einträge, die wegfallen] } wie planAssignUnknown.
export function planMoveToUnknown(entries, isGone) {
  const targets = new Map(entries
    .filter((e) => !e.source_id)
    .map((e) => [e.printing_id, { entry: e, changed: false }]));
  const remove = [];

  for (const entry of entries) {
    if (!entry.source_id || !isGone(entry.source_id)) continue;
    const target = targets.get(entry.printing_id);
    if (target) {
      const quantity = Math.min(MAX_QUANTITY, target.entry.quantity + entry.quantity);
      target.entry = { ...target.entry, quantity };
      target.changed = true;
      remove.push(entry);
    } else {
      // Erster Eintrag "unbekannt" für diesen Druck: einfach umhängen
      targets.set(entry.printing_id, { entry: { ...entry, source_id: null }, changed: true });
    }
  }
  const put = [...targets.values()].filter((t) => t.changed).map((t) => t.entry);
  return { put, remove };
}
