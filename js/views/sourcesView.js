// sourcesView.js – Reiter "Quellen" in der Sammlung: woher meine Karten stammen.
//   #sammlung/quellen        Liste aller Quellen mit Kartenzahl
//   #sammlung/quellen/neu    neue Quelle anlegen
//   #sammlung/quellen/<ID>   Quelle bearbeiten oder löschen
// Daten kommen nur über storage.js, Zählen/Sortieren nur über logic/.

import {
  getSources, createSource, updateSource, deleteSource, getCollection, getAllCards, getAllPrintings,
  assignUnknownToSource, getDiaryEntries,
} from '../storage.js';
import { buildSearchEntries, getFilterOptions } from '../logic/filter.js';
import {
  copiesBySource, kindSuggestions, sortSources, formatSourceDate,
} from '../logic/sources.js';
import { make } from './cardList.js';
import { fillSelect, showMessage, lockButton } from './ui.js';

const NEW_ID = 'neu';   // Adresse #sammlung/quellen/neu = neue Quelle

let setNames = null;     // Map set_code → Set-Name, aus den Kartendaten (null = noch nicht geladen)
let setOfPrinting = new Map();   // printing_id → set_code (für die Sammelzuordnung)
let currentId = null;    // ID der Quelle, die gerade bearbeitet wird (null = neue Quelle)
let loadToken = 0;       // verhindert, dass ein langsames altes Laden ein neueres überschreibt
// Wohin nach dem Speichern? Kam man aus "Erfassen" (Link "+ Neue Quelle"), geht es dorthin
// zurück, und die neue Quelle wird dort gleich ausgewählt. Sonst zur Liste der Quellen.
const LIST_HASH = '#sammlung/quellen';
const QUICK_ADD_HASH = '#suche/erfassen';
let returnHash = LIST_HASH;

const el = (id) => document.getElementById(id);
const formatNumber = (n) => n.toLocaleString('de-DE');
const copiesText = (n) => `${formatNumber(n)} ${n === 1 ? 'Karte' : 'Karten'}`;

function setStatus(element, text, type = '') {
  element.classList.toggle('error', type === 'error');
  element.textContent = text;
}

// Set-Namen aus den Kartendaten (einmal laden, nach neuem Import wieder)
async function loadSetNames() {
  if (!setNames) {
    const [cards, printings] = await Promise.all([getAllCards(), getAllPrintings()]);
    const { sets } = getFilterOptions(buildSearchEntries(cards, printings));
    setNames = new Map(sets.map((set) => [set.code, set.name]));
    setOfPrinting = new Map(printings.map((p) => [p.id, p.set_code]));
  }
  return setNames;
}

// "Booster-Display · Arthurian Legends · 2.12.2026"
function sourceDetails(source, names) {
  const parts = [source.kind];
  if (source.set_code) parts.push(names.get(source.set_code) ?? source.set_code);
  if (source.acquired_on) parts.push(formatSourceDate(source.acquired_on));
  return parts.join(' · ');
}

// ===== Liste =====

async function showList() {
  const token = ++loadToken;
  el('sources-overview').hidden = false;
  el('source-detail').hidden = true;
  const status = el('sources-status');
  setStatus(status, 'Quellen werden geladen …');

  try {
    const [sources, collection, names] = await Promise.all([getSources(), getCollection(), loadSetNames()]);
    if (token !== loadToken) return;
    const copies = copiesBySource(collection);

    setStatus(status, sources.length === 0
      ? 'Noch keine Quellen. Lege eine an, z. B. für ein Booster-Display oder einen Tausch.'
      : '');

    const items = sortSources(sources).map((source) => {
      const link = make('a', 'deck-link');
      link.href = `#sammlung/quellen/${encodeURIComponent(source.id)}`;
      const row = make('span', 'deck-name-row');
      row.append(make('span', 'deck-name', source.name),
        make('span', 'deck-badge', copiesText(copies.get(source.id) ?? 0)));
      link.append(row, make('span', 'deck-counts', sourceDetails(source, names)));
      const item = make('li');
      item.append(link);
      return item;
    });

    // Karten ohne Herkunft als eigene Zeile (nicht antippbar), damit man sieht, was noch fehlt
    const unknown = copies.get(null) ?? 0;
    if (unknown > 0) {
      const item = make('li', 'deck-link');
      const row = make('span', 'deck-name-row');
      row.append(make('span', 'deck-name', 'Herkunft unbekannt'), make('span', 'deck-badge', copiesText(unknown)));
      item.append(row);
      items.push(item);
    }
    el('source-list').replaceChildren(...items);
  } catch (error) {
    if (token !== loadToken) return;
    console.error('Quellen konnten nicht geladen werden:', error);
    setStatus(status, `Quellen konnten nicht geladen werden: ${error.message}`, 'error');
  }
}

// ===== Anlegen und Bearbeiten =====

async function showForm(id) {
  const token = ++loadToken;
  el('sources-overview').hidden = true;
  el('source-detail').hidden = false;
  el('source-form').hidden = true;
  el('source-delete-box').hidden = true;
  el('source-assign-box').hidden = true;
  showMessage(el('source-assign-message'), '');
  showMessage(el('source-save-message'), '');
  showMessage(el('source-delete-message'), '');
  const status = el('source-status');
  setStatus(status, 'Wird geladen …');

  try {
    const [sources, collection, names, diary] = await Promise.all(
      [getSources(), getCollection(), loadSetNames(), getDiaryEntries()]);
    if (token !== loadToken) return;

    const isNew = id === NEW_ID;
    const source = isNew ? null : sources.find((s) => s.id === id);
    if (!isNew && !source) {
      setStatus(status, 'Diese Quelle gibt es nicht (mehr).', 'error');
      return;
    }
    currentId = source?.id ?? null;
    setStatus(status, '');

    // Vorschläge für die Art und Auswahl der Sets
    el('source-kind-options').replaceChildren(...kindSuggestions(sources).map((kind) => {
      const option = document.createElement('option');
      option.value = kind;
      return option;
    }));
    fillSelect(el('source-set'), 'Kein Set',
      [...names].map(([code, name]) => ({ value: code, label: name })));

    el('source-form-title').textContent = isNew ? 'Neue Quelle' : 'Quelle bearbeiten';
    el('source-kind').value = source?.kind ?? '';
    el('source-name').value = source?.name ?? '';
    // Ein Set, das es in den Kartendaten nicht (mehr) gibt, trotzdem anzeigen statt still zu ändern
    if (source?.set_code && !names.has(source.set_code)) {
      const option = document.createElement('option');
      option.value = source.set_code;
      option.textContent = source.set_code;
      el('source-set').append(option);
    }
    el('source-set').value = source?.set_code ?? '';
    el('source-date').value = source?.acquired_on ?? '';
    el('source-note').value = source?.note ?? '';
    el('source-form').hidden = false;

    // Jede Quelle gehört zu einem Tagebuch-Eintrag. Name, Datum und Notiz pflegt man dort;
    // hier bleiben nur Art und Set (die ausgeblendeten Felder behalten ihre Werte).
    const entry = isNew ? null : diary.find((e) => e.source_id === source.id);
    document.querySelectorAll('.source-diary-field').forEach((field) => { field.hidden = Boolean(entry); });
    el('source-new-hint').hidden = !isNew;
    const diaryLink = el('source-diary-link');
    diaryLink.hidden = !entry;
    if (entry) {
      const link = document.createElement('a');
      link.href = `#tagebuch/${encodeURIComponent(entry.id)}`;
      link.textContent = `„${entry.title}“`;   // textContent: Titel nie als HTML
      diaryLink.replaceChildren('Name, Datum und Notiz pflegst du im Tagebuch-Eintrag ', link, '.');
    }

    if (!isNew) {
      const copies = copiesBySource(collection).get(source.id) ?? 0;
      el('source-copies').textContent = copies === 0
        ? 'Aus dieser Quelle sind keine Karten in deiner Sammlung.'
        : `Aus dieser Quelle stammen ${copiesText(copies)}. Beim Löschen bleiben sie in deiner Sammlung und bekommen „Herkunft unbekannt“. Der Tagebuch-Eintrag bleibt.`;
      el('source-delete-box').hidden = false;
      renderAssignBox(collection, names, source.set_code);
    } else {
      el('source-kind').focus();
    }
  } catch (error) {
    if (token !== loadToken) return;
    console.error('Quelle konnte nicht geladen werden:', error);
    setStatus(status, `Fehler beim Laden: ${error.message}`, 'error');
  }
}

async function handleSave(event) {
  event.preventDefault();   // Formular nicht "abschicken", sondern selbst speichern
  const messageEl = el('source-save-message');
  const unlock = lockButton(el('source-save-button'), 'Speichern …');
  showMessage(messageEl, '');

  const fields = {
    kind: el('source-kind').value,
    name: el('source-name').value,
    set_code: el('source-set').value,
    acquired_on: el('source-date').value,
    note: el('source-note').value,
  };
  try {
    let selectId = null;
    if (currentId) {
      await updateSource(currentId, fields);
    } else {
      const created = await createSource(fields);
      // Aus "Erfassen" gekommen: dort gleich die neue Quelle auswählen
      if (returnHash === QUICK_ADD_HASH) selectId = created.id;
    }
    window.dispatchEvent(new CustomEvent('sources-changed', { detail: { source: 'sources', selectId } }));
    location.hash = returnHash;   // zurück, woher man kam
  } catch (error) {
    console.error('Quelle konnte nicht gespeichert werden:', error);
    showMessage(messageEl, error.message, 'error');
  } finally {
    unlock();
  }
}

// ===== Sammelzuordnung =====

// Exemplare ohne Herkunft pro Set: Map set_code → Anzahl
function unknownCopiesBySet(collection) {
  const counts = new Map();
  for (const entry of collection) {
    if (entry.source_id) continue;
    const code = setOfPrinting.get(entry.printing_id);
    if (!code) continue;   // Druck fehlt in den Kartendaten
    counts.set(code, (counts.get(code) ?? 0) + entry.quantity);
  }
  return counts;
}

let unknownCounts = new Map();   // zuletzt berechnete Anzahlen (für Button-Text und Rückfrage)

// Bereich "Karten ohne Herkunft zuordnen": nur Sets, aus denen es solche Karten gibt.
//   preferredSet = Set der Quelle (vorausgewählt, falls vorhanden)
function renderAssignBox(collection, names, preferredSet) {
  unknownCounts = unknownCopiesBySet(collection);
  const select = el('source-assign-set');
  const options = [...unknownCounts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([code, count]) => ({ value: code, label: `${names.get(code) ?? code} (${formatNumber(count)})` }));
  fillSelect(select, null, options);
  if (preferredSet && unknownCounts.has(preferredSet)) select.value = preferredSet;

  el('source-assign-box').hidden = false;
  select.disabled = options.length === 0;
  updateAssignButton();
}

function updateAssignButton() {
  const button = el('source-assign-button');
  const code = el('source-assign-set').value;
  const count = unknownCounts.get(code) ?? 0;
  button.disabled = count === 0;
  button.textContent = count === 0
    ? 'Keine Karten ohne Herkunft'
    : `Alle ${copiesText(count)} ohne Herkunft aus ${setNames?.get(code) ?? code} hierher`;
}

async function handleAssign() {
  if (!currentId) return;
  const code = el('source-assign-set').value;
  const count = unknownCounts.get(code) ?? 0;
  if (count === 0) return;
  const setName = setNames?.get(code) ?? code;
  const name = el('source-name').value.trim();
  if (!window.confirm(`${copiesText(count)} ohne Herkunft aus ${setName} der Quelle „${name}“ zuordnen?`)) {
    return;
  }

  const messageEl = el('source-assign-message');
  const unlock = lockButton(el('source-assign-button'), 'Wird zugeordnet …');
  try {
    const printingIds = [...setOfPrinting].filter(([, setCode]) => setCode === code).map(([id]) => id);
    const assigned = await assignUnknownToSource(currentId, printingIds);
    window.dispatchEvent(new CustomEvent('collection-changed', { detail: { source: 'sources' } }));
    // Zahlen neu berechnen und Erfolg melden
    const [collection, names] = await Promise.all([getCollection(), loadSetNames()]);
    renderAssignBox(collection, names, code);
    const copies = copiesBySource(collection).get(currentId) ?? 0;
    el('source-copies').textContent = `Aus dieser Quelle stammen ${copiesText(copies)}. ` +
      'Beim Löschen bleiben sie in deiner Sammlung und bekommen „Herkunft unbekannt“.';
    showMessage(messageEl, `${copiesText(assigned)} zugeordnet.`, 'success');
  } catch (error) {
    console.error('Sammelzuordnung fehlgeschlagen:', error);
    showMessage(messageEl, `Zuordnen fehlgeschlagen: ${error.message}`, 'error');
  } finally {
    unlock();
    updateAssignButton();   // lockButton setzt den alten Text zurück
  }
}

async function handleDelete() {
  if (!currentId) return;
  const name = el('source-name').value.trim();
  if (!window.confirm(`Quelle „${name}“ wirklich löschen?\n\nDie Karten bleiben in deiner Sammlung, ` +
    'nur ihre Herkunft geht verloren.')) {
    return;
  }
  const messageEl = el('source-delete-message');
  const unlock = lockButton(el('source-delete-button'), 'Löschen …');
  try {
    await deleteSource(currentId);
    window.dispatchEvent(new CustomEvent('sources-changed', { detail: { source: 'sources' } }));
    window.dispatchEvent(new CustomEvent('collection-changed', { detail: { source: 'sources' } }));
    location.hash = 'sammlung/quellen';
  } catch (error) {
    console.error('Quelle konnte nicht gelöscht werden:', error);
    showMessage(messageEl, error.message, 'error');
  } finally {
    unlock();
  }
}

// ===== Start und Anzeigen =====

// Von collectionView.js aufgerufen. id = null → Liste, 'neu' → neue Quelle, sonst bearbeiten.
export function showSourcesView(id) {
  if (id) {
    showForm(id);
  } else {
    showList();
  }
}

export function hideSourcesView() {
  loadToken++;   // laufendes Laden ignorieren
  el('sources-overview').hidden = true;
  el('source-detail').hidden = true;
}

export function initSourcesView() {
  // Merken, von wo aus das Formular geöffnet wurde (oldURL = Adresse vorher)
  window.addEventListener('hashchange', (event) => {
    if (!location.hash.startsWith(`${LIST_HASH}/`)) return;
    const from = new URL(event.oldURL).hash;
    returnHash = from === QUICK_ADD_HASH ? QUICK_ADD_HASH : LIST_HASH;
  });
  el('source-form').addEventListener('submit', handleSave);
  el('source-delete-button').addEventListener('click', handleDelete);
  el('source-assign-set').addEventListener('change', updateAssignButton);
  el('source-assign-button').addEventListener('click', handleAssign);
  window.addEventListener('carddata-changed', () => {
    setNames = null;
  });
  // Abgleich hat Quellen geändert, während die Liste sichtbar ist → neu laden
  const refreshListIfVisible = (event) => {
    if (event.detail?.source !== 'sources' && !el('sources-overview').hidden && !el('view-sammlung').hidden) {
      showList();
    }
  };
  window.addEventListener('sources-changed', refreshListIfVisible);
  window.addEventListener('collection-changed', refreshListIfVisible);
}
