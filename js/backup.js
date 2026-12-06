// backup.js – Export und Import der Sammlung als JSON-Datei.
// Die Datei ist Backup und Umzugsweg zugleich (später auch für den Upload zu Supabase).
//
// Ablauf Import: Datei lesen → parseBackup() prüft alles und liefert eine Vorschau →
// die Ansicht fragt nach → applyImport() ersetzt die Sammlung.

import { getAllCards, getAllPrintings, getCollection, replaceCollection, setMeta } from './storage.js';
import { MAX_QUANTITY } from './logic/sync.js';

const APP_ID = 'sorcery-collection-manager';
const FORMAT_VERSION = 1;

// Dieselben Grenzen wie in der Online-Datenbank (supabase/schema.sql). Ein Eintrag darüber
// würde beim Hochladen abgelehnt und den Abgleich blockieren.
const MAX_NOTE_LENGTH = 1000;
const MAX_CONDITION_LENGTH = 50;
const MAX_PRINTING_ID_LENGTH = 100;

// ===== Export =====

// Baut das Backup-Objekt (reine Funktion).
// printing_slug und card_name sind Zusatzinfos: lesbar für Menschen und Reserveschlüssel,
// falls die API einmal neue IDs vergibt.
export function buildBackup(collection, printings, cards, now = new Date()) {
  const printingById = new Map(printings.map((p) => [p.id, p]));
  const cardById = new Map(cards.map((c) => [c.id, c]));

  return {
    app: APP_ID,
    format_version: FORMAT_VERSION,
    exported_at: now.toISOString(),
    collection: collection.map((entry) => {
      const printing = printingById.get(entry.printing_id);
      const card = printing ? cardById.get(printing.card_id) : undefined;
      // Interne Felder für den Abgleich gehören nicht ins Backup
      const { sync_pending, deleted, local_rev, ...data } = entry;
      return {
        ...data,
        printing_slug: printing?.slug ?? null,
        card_name: card?.name ?? null,
      };
    }),
  };
}

// Erzeugt den Inhalt der Backup-Datei. Liefert { text, filename, entryCount, copies }.
export async function exportCollection() {
  const [collection, printings, cards] =
    await Promise.all([getCollection(), getAllPrintings(), getAllCards()]);

  const now = new Date();
  const backup = buildBackup(collection, printings, cards, now);
  const date = now.toISOString().slice(0, 10); // "2026-12-05"

  await setMeta('lastExportAt', now.toISOString());

  return {
    // Eingerückt (2 Leerzeichen), damit die Datei auch für Menschen lesbar ist
    text: JSON.stringify(backup, null, 2),
    filename: `sorcery-sammlung-${date}.json`,
    entryCount: collection.length,
    copies: collection.reduce((sum, e) => sum + e.quantity, 0),
  };
}

// ===== Import: prüfen (reine Funktion) =====

const isNonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';

// Prüft den Text einer Backup-Datei.
//   text       = Dateiinhalt
//   printings  = bekannte Drucke aus den Kartendaten (für die Zuordnung)
// Wirft einen Fehler, wenn die Datei als Ganzes unbrauchbar ist.
// Sonst: { entries, invalidCount, unknownCount, remappedCount, copies, exportedAt }
export function parseBackup(text, printings) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Die Datei ist kein gültiges JSON.');
  }

  if (data?.app !== APP_ID) {
    throw new Error('Das ist keine Backup-Datei dieser App.');
  }
  if (!Number.isInteger(data.format_version) || data.format_version < 1) {
    throw new Error('Die Backup-Datei hat keine gültige Format-Version.');
  }
  if (data.format_version > FORMAT_VERSION) {
    throw new Error('Die Backup-Datei stammt von einer neueren Version der App und kann hier nicht gelesen werden.');
  }
  if (!Array.isArray(data.collection)) {
    throw new Error('Die Backup-Datei enthält keine Sammlung.');
  }

  const printingIds = new Set(printings.map((p) => p.id));
  const printingIdBySlug = new Map(printings.filter((p) => p.slug).map((p) => [p.slug, p.id]));
  const seenIds = new Set();
  const now = new Date().toISOString();

  const entries = [];
  let invalidCount = 0;
  let unknownCount = 0;
  let remappedCount = 0;

  for (const raw of data.collection) {
    // Pflichtfelder prüfen
    const validQuantity = Number.isInteger(raw?.quantity) && raw.quantity >= 1 && raw.quantity <= MAX_QUANTITY;
    const hasPrinting = isNonEmptyString(raw?.printing_id) || isNonEmptyString(raw?.printing_slug);
    const tooLong = (typeof raw?.note === 'string' && [...raw.note].length > MAX_NOTE_LENGTH) ||
      (typeof raw?.condition === 'string' && [...raw.condition].length > MAX_CONDITION_LENGTH);
    if (!validQuantity || !hasPrinting || tooLong) {
      invalidCount++;
      continue;
    }

    // Druck zuordnen: erst über die ID, sonst über den Slug (Reserveschlüssel)
    let printingId = raw.printing_id;
    let isUnknown = false;
    if (!printingIds.has(printingId)) {
      const bySlug = printingIdBySlug.get(raw.printing_slug);
      if (bySlug) {
        printingId = bySlug;
      } else if (isNonEmptyString(printingId) && printingId.length <= MAX_PRINTING_ID_LENGTH) {
        // Unbekannter Druck: trotzdem übernehmen, damit nichts verloren geht.
        // "Meine Sammlung" zeigt dafür eine Warnung.
        isUnknown = true;
      } else {
        // Nur ein Slug, der zu keinem Druck passt: nicht zuzuordnen
        invalidCount++;
        continue;
      }
    }

    // ID übernehmen (wichtig für Phase 2). Fehlt sie, bekommt der Eintrag eine neue.
    // Doppelte IDs wären ein Widerspruch in der Datei → zweiten Eintrag überspringen.
    const id = isNonEmptyString(raw.id) ? raw.id : crypto.randomUUID();
    if (seenIds.has(id)) {
      invalidCount++;
      continue;
    }
    seenIds.add(id);

    if (isUnknown) unknownCount++;
    if (printingId !== raw.printing_id) remappedCount++;

    entries.push({
      id,
      printing_id: printingId,
      quantity: raw.quantity,
      condition: isNonEmptyString(raw.condition) ? raw.condition : null,
      note: typeof raw.note === 'string' ? raw.note : '',
      created_at: isNonEmptyString(raw.created_at) ? raw.created_at : now,
      updated_at: isNonEmptyString(raw.updated_at) ? raw.updated_at : now,
    });
  }

  return {
    entries,
    invalidCount,
    unknownCount,
    remappedCount,
    copies: entries.reduce((sum, e) => sum + e.quantity, 0),
    exportedAt: isNonEmptyString(data.exported_at) ? data.exported_at : null,
  };
}

// ===== Import: vorbereiten und anwenden =====

// Liest und prüft eine Datei. Ändert noch nichts.
// Liefert die Vorschau aus parseBackup() plus currentCopies (aktuelle Sammlung) für die Rückfrage.
export async function prepareImport(file) {
  const text = await file.text();
  const [printings, collection] = await Promise.all([getAllPrintings(), getCollection()]);
  const preview = parseBackup(text, printings);
  return {
    ...preview,
    currentCopies: collection.reduce((sum, e) => sum + e.quantity, 0),
  };
}

// Ersetzt die Sammlung durch die geprüften Einträge.
export async function applyImport(preview) {
  await replaceCollection(preview.entries);
}
