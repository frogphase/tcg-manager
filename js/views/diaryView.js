// diaryView.js – Ansicht "Tagebuch" (wie ein Film-Tagebuch: schnell eintragen, Details nach Lust):
// - #tagebuch        Schnell-Eintrag (nur Datum und Titel) und alle Einträge nach Monaten
// - #tagebuch/<id>   ein Eintrag zum Lesen: Typ, Datum, Titel und die ausgefüllten Bausteine,
//                    dazu der Knopf "Bearbeiten"
// - #tagebuch/<id>/bearbeiten  Formular: Typ, Datum, Titel und aufklappbare Bausteine, alle optional:
//                    Ort / Event, Deck (mit eingefrorenem Stand), Matches, Platzierung,
//                    Kauf / Herkunft (verknüpfte Quelle) und Notiz
// Daten nur über storage.js, Prüfen/Zählen/Sortieren nur über logic/diary.js.

import {
  getDiaryEntries, getDiaryEntry, createDiaryEntry, updateDiaryEntry, deleteDiaryEntry,
  getDecks, getSources, createSourceForEntry, deleteSource, getCollection, getAllCards, getAllPrintings,
} from '../storage.js';
import {
  recordText, deckDiff, todayIso, formatLongDate, MATCH_RESULTS, MATCH_RESULT_LABELS, MATCH_RESULT_SHORT,
  MAX_DIARY_MATCHES, MAX_OPPONENT_LENGTH, DIARY_KINDS, DIARY_KIND_LABELS, KINDS_WITH_PRICE,
} from '../logic/diary.js';
import { sortDecks } from '../logic/decks.js';
import { copiesBySource, kindSuggestions } from '../logic/sources.js';
import { compareText } from '../logic/sort.js';
import { buildSearchEntries, getFilterOptions } from '../logic/filter.js';
import { make } from './cardList.js';
import { fillSelect, showMessage, lockButton } from './ui.js';
import { copyDeckList } from './deckParts.js';
import {
  diaryItemHead, renderDiaryMonths, renderEntrySections, snapshotInfoText, kindTag,
} from './diaryParts.js';

// Kartendaten, einmal geladen: { cardsById, setNames }
let cardData = null;
let currentId = null;      // angezeigter Eintrag (null = Liste)
let currentMode = 'read';  // 'read' (Leseansicht) oder 'edit' (Formular)
let current = null;        // { entry, decks, sources, collection, copies } des angezeigten Eintrags
let formMatches = [];      // Matches im Formular (noch nicht gespeichert)
const EDIT_PART = 'bearbeiten';   // #tagebuch/<id>/bearbeiten = Formular
let loadToken = 0;         // gegen veraltete Antworten (wie in den anderen Ansichten)

const el = (id) => document.getElementById(id);
const formatNumber = (n) => n.toLocaleString('de-DE');

async function loadCardData() {
  if (!cardData) {
    const [cards, printings] = await Promise.all([getAllCards(), getAllPrintings()]);
    const { sets } = getFilterOptions(buildSearchEntries(cards, printings));
    cardData = {
      cardsById: new Map(cards.map((card) => [card.id, card])),
      printingsById: new Map(printings.map((printing) => [printing.id, printing])),
      setNames: new Map(sets.map((set) => [set.code, set.name])),
    };
  }
  return cardData;
}

function setStatus(element, text, type = '') {
  element.className = `list-status ${type}`.trim();
  element.textContent = text;
}

// ===== Liste =====

async function showList() {
  const token = ++loadToken;
  currentId = null;
  current = null;
  el('diary-detail').hidden = true;
  el('diary-overview').hidden = false;
  if (!el('diary-quick-date').value) el('diary-quick-date').value = todayIso();

  try {
    const entries = await getDiaryEntries();
    if (token !== loadToken) return;
    setStatus(el('diary-status'), entries.length === 0
      ? 'Noch keine Einträge. Trag oben deinen ersten Spieleabend, ein Turnier oder einen Kauf ein.'
      : '');
    el('diary-list').replaceChildren(...renderDiaryMonths(entries, (entry) => {
      const link = make('a', 'diary-link');
      link.href = `#tagebuch/${encodeURIComponent(entry.id)}`;
      link.append(diaryItemHead(entry));
      const item = make('li', 'diary-item');
      item.append(link);
      return item;
    }));
  } catch (error) {
    if (token !== loadToken) return;
    console.error('Tagebuch konnte nicht geladen werden:', error);
    setStatus(el('diary-status'), `Tagebuch konnte nicht geladen werden: ${error.message}`, 'error');
  }
}

// ===== Typ-Auswahl (Tipp-Knöpfe) =====

// Baut die Knöpfe für die Typen in container. Ein Typ ist gewählt (aria-pressed="true"),
// nochmal antippen hebt die Auswahl auf (= kein Typ).
function buildKindPicker(container) {
  container.replaceChildren(...DIARY_KINDS.map((kind) => {
    const button = make('button', `diary-kind-option diary-kind-${kind}`, DIARY_KIND_LABELS[kind]);
    button.type = 'button';
    button.dataset.kind = kind;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => {
      setPickedKind(container, button.getAttribute('aria-pressed') === 'true' ? null : kind);
    });
    return button;
  }));
}

// Setzt die Auswahl und blendet das Feld "Preis" ein, wenn der Typ einen Preis hat (Kauf)
function setPickedKind(container, kind) {
  for (const button of container.children) {
    button.setAttribute('aria-pressed', String(button.dataset.kind === kind));
  }
  const priceField = el(container.dataset.priceField);
  if (priceField) priceField.hidden = !KINDS_WITH_PRICE.includes(kind);
}

// 119.9 → "119,90" fürs Eingabefeld (ohne €-Zeichen)
const priceInputText = (price) => (price === null || price === undefined
  ? '' : price.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }));

function pickedKind(container) {
  return [...container.children].find((b) => b.getAttribute('aria-pressed') === 'true')?.dataset.kind ?? null;
}

// Schnell-Eintrag: nur Datum und Titel, optional der Typ
async function handleQuickSubmit(event) {
  event.preventDefault();
  const messageEl = el('diary-quick-message');
  const unlock = lockButton(el('diary-quick-button'), 'Speichere …');
  try {
    await createDiaryEntry({
      entry_date: el('diary-quick-date').value,
      title: el('diary-quick-title').value,
      kind: pickedKind(el('diary-quick-kind')),
      price: el('diary-quick-price').value,
    });
    el('diary-quick-title').value = '';
    el('diary-quick-price').value = '';
    setPickedKind(el('diary-quick-kind'), null);
    showMessage(messageEl, 'Eingetragen. Tippe den Eintrag an, um Details zu ergänzen.', 'success');
    await showList();
  } catch (error) {
    console.error('Eintrag konnte nicht gespeichert werden:', error);
    showMessage(messageEl, error.message, 'error');
  } finally {
    unlock();
  }
}

// ===== Ein Eintrag =====

// mode: 'read' (Leseansicht) oder 'edit' (Formular)
async function showEntry(id, mode) {
  const token = ++loadToken;
  currentId = id;
  currentMode = mode;
  el('diary-overview').hidden = true;
  el('diary-detail').hidden = false;
  el('diary-form').hidden = true;
  el('diary-read').hidden = true;
  el('diary-delete-button').hidden = true;
  ['diary-delete-message', 'diary-source-message'].forEach((m) => showMessage(el(m), ''));
  if (mode === 'edit') showMessage(el('diary-save-message'), '');
  // Zurück: aus dem Formular zur Leseansicht, aus der Leseansicht zur Liste
  const back = el('diary-back');
  back.href = mode === 'edit' ? `#tagebuch/${encodeURIComponent(id)}` : '#tagebuch';
  back.textContent = mode === 'edit' ? '← Abbrechen' : '← Tagebuch';
  setStatus(el('diary-entry-status'), 'Wird geladen …');

  try {
    const [entry, decks, sources, collection] = await Promise.all(
      [getDiaryEntry(id), getDecks(), getSources(), getCollection(), loadCardData()]);
    if (token !== loadToken) return;
    if (!entry) {
      current = null;
      setStatus(el('diary-entry-status'), 'Diesen Eintrag gibt es nicht (mehr).', 'error');
      return;
    }
    current = { entry, decks, sources, collection, copies: copiesBySource(collection) };
    setStatus(el('diary-entry-status'), '');
    if (mode === 'edit') {
      fillForm();
    } else {
      renderRead();
    }
  } catch (error) {
    if (token !== loadToken) return;
    console.error('Eintrag konnte nicht geladen werden:', error);
    setStatus(el('diary-entry-status'), `Eintrag konnte nicht geladen werden: ${error.message}`, 'error');
  }
}

// ===== Leseansicht =====

function renderRead() {
  const { entry, decks } = current;
  const { cardsById } = cardData;
  const read = el('diary-read');
  read.hidden = false;

  // Kopf: Typ und Datum, darunter der Titel, rechts "Bearbeiten"
  const edit = make('a', 'button button-secondary diary-edit-button', 'Bearbeiten');
  edit.href = `#tagebuch/${encodeURIComponent(entry.id)}/${EDIT_PART}`;
  const metaRow = make('div', 'diary-read-meta');
  const tag = kindTag(entry.kind);
  if (tag) metaRow.append(tag);
  metaRow.append(make('span', 'diary-read-date', formatLongDate(entry.entry_date)));
  const headText = make('div', 'diary-read-head-text');
  headText.append(metaRow, make('h2', 'diary-read-heading', entry.title));
  const head = make('header', 'diary-read-head');
  head.append(headText, edit);

  // Deck: Vergleich mit heute und Knöpfe (nur im eigenen Tagebuch)
  const deckExtra = [];
  if (entry.deck_snapshot) {
    const snapshot = entry.deck_snapshot;
    const deckNow = decks.find((d) => d.id === entry.deck_id);
    if (!deckNow) {
      deckExtra.push(make('p', 'hint', 'Das Deck gibt es nicht mehr. Der Stand hier bleibt erhalten.'));
    } else {
      const diff = deckDiff(snapshot.cards, deckNow.cards);
      const link = make('a', '', 'Deck öffnen');
      link.href = `#decks/${encodeURIComponent(deckNow.id)}`;
      const line = make('p', 'hint');
      line.append(diff.length === 0
        ? 'Das Deck ist seitdem unverändert. '
        : `Seitdem im Deck geändert: ${diffText(diff, cardsById)}. `, link);
      deckExtra.push(line);
      if (diff.length > 0) {
        const refresh = make('button', 'button button-secondary', 'Durch aktuellen Deck-Stand ersetzen');
        refresh.type = 'button';
        refresh.addEventListener('click', () => refreshSnapshot(refresh));
        deckExtra.push(refresh);
      }
    }
    // Liste von damals kopieren (z. B. um die Version von damals wieder zu spielen)
    const copyButton = make('button', 'button button-secondary', 'Liste von damals kopieren');
    copyButton.type = 'button';
    const copyMessage = make('p', 'message');
    copyMessage.setAttribute('role', 'status');
    const fallback = make('textarea', 'copy-fallback');
    fallback.rows = 8;
    fallback.readOnly = true;
    fallback.hidden = true;
    fallback.setAttribute('aria-label', 'Deckliste zum Kopieren');
    copyButton.addEventListener('click', () => copyDeckList(snapshot.cards, cardsById, copyMessage, fallback));
    deckExtra.push(copyButton, copyMessage, fallback);
  }

  read.replaceChildren(head, ...renderEntrySections(entry, {
    cardsById,
    deckExtra,
    source: sourceReadParts(),
    sourceTitle: 'Karten aus diesem Eintrag',
    emptyText: 'Noch keine Details. Tippe auf „Bearbeiten“, um Ort, Deck, Matches und mehr zu ergänzen.',
  }), make('p', 'message success diary-read-message', ''));
}

// Link "Karten erfassen": öffnet die Schnellerfassung mit dieser Herkunft vorausgewählt
// (Signal "sources-changed" mit selectId, wie nach "+ Neue Quelle" in der Schnellerfassung)
function erfassenLink(source) {
  const link = make('a', '', 'Karten erfassen');
  link.href = '#suche/erfassen';
  link.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent('sources-changed', { detail: { source: 'diary', selectId: source.id } }));
  });
  return link;
}

// Die verknüpfte Quelle des Eintrags oder null
const linkedSource = () => current.sources.find((s) => s.id === current.entry.source_id) ?? null;

// "Booster-Display · Arthurian Legends · 36 Karten erfasst"
function sourceInfoText(source) {
  const count = current.copies.get(source.id) ?? 0;
  const parts = [source.kind];
  if (source.set_code) parts.push(cardData.setNames.get(source.set_code) ?? source.set_code);
  parts.push(count === 0 ? 'noch keine Karten erfasst' : `${formatNumber(count)} ${count === 1 ? 'Karte' : 'Karten'} erfasst`);
  return parts.join(' · ');
}

// Karten aus dieser Quelle, nach Namen sortiert: "3× Fireball (Foil)"
function sourceCardLines(sourceId) {
  const { cardsById, printingsById } = cardData;
  return current.collection
    .filter((entry) => entry.source_id === sourceId)
    .map((entry) => {
      const printing = printingsById.get(entry.printing_id);
      const name = cardsById.get(printing?.card_id)?.name ?? `Unbekannter Druck (${entry.printing_id})`;
      const extra = [printing?.set_name, printing?.finish && printing.finish !== 'Standard' ? printing.finish : null]
        .filter(Boolean).join(', ');
      return { name, text: `${entry.quantity}× ${name}${extra ? ` (${extra})` : ''}` };
    })
    .sort((a, b) => compareText(a.name, b.name));
}

// Kasten "Karten aus diesem Eintrag" der Leseansicht, oder null ohne Herkunft
function sourceReadParts() {
  const source = linkedSource();
  if (!source) return null;
  const erfassen = erfassenLink(source);
  const page = make('a', '', 'Karten ohne Herkunft zuordnen');
  page.href = `#sammlung/quellen/${encodeURIComponent(source.id)}`;
  const links = make('p', 'hint');
  links.append(erfassen, ' · ', page);
  const parts = [make('p', '', sourceInfoText(source)), links];

  const lines = sourceCardLines(source.id);
  if (lines.length > 0) {
    const details = make('details', 'diary-snapshot-details');
    const list = make('ul', 'diary-snapshot-list');
    list.append(...lines.map((line) => make('li', '', line.text)));
    details.append(make('summary', '', `Karten ansehen (${formatNumber(lines.length)} verschiedene)`), list);
    parts.push(details);
  }
  return parts;
}

// Die gespeicherten Felder eines Eintrags (für Speichern ohne Formular)
const fieldsOf = (entry) => ({ ...entry });

// "Durch aktuellen Deck-Stand ersetzen" in der Leseansicht
async function refreshSnapshot(button) {
  const unlock = lockButton(button, 'Ersetze …');
  try {
    const saved = await updateDiaryEntry(current.entry.id, fieldsOf(current.entry), { refreshDeck: true });
    current = { ...current, entry: saved, decks: await getDecks() };
    renderRead();
    showMessage(el('diary-read').querySelector('.diary-read-message'), 'Deck-Stand ersetzt.', 'success');
  } catch (error) {
    console.error('Deck-Stand konnte nicht ersetzt werden:', error);
    unlock();
    window.alert(`Ersetzen fehlgeschlagen: ${error.message}`);
  }
}

// ===== Formular =====

// Formular mit dem gespeicherten Stand füllen. Bausteine mit Inhalt sind aufgeklappt.
function fillForm() {
  const { entry } = current;
  el('diary-form').hidden = false;
  el('diary-delete-button').hidden = false;
  setPickedKind(el('diary-kind'), entry.kind);
  el('diary-price').value = priceInputText(entry.price);
  el('diary-date').value = entry.entry_date;
  el('diary-title').value = entry.title;
  el('diary-place').value = entry.place;
  el('diary-placement').value = entry.placement;
  el('diary-note').value = entry.note;
  formMatches = entry.matches.map((m) => ({ ...m }));
  // Felder für eine neue Quelle: Name aus dem Titel dieses Eintrags vorschlagen

  fillDeckSelect();
  fillSourceSelect();
  renderMatches();
  renderDeckBlock();
  renderSourceBlock();

  el('diary-block-place').open = Boolean(entry.place);
  el('diary-block-deck').open = Boolean(entry.deck_snapshot);
  el('diary-block-matches').open = entry.matches.length > 0;
  el('diary-block-placement').open = Boolean(entry.placement);
  el('diary-block-source').open = Boolean(entry.source_id);
  el('diary-block-note').open = Boolean(entry.note);
  updateSummaries();
}

// Kurzer Wert neben der Überschrift eines Bausteins, damit man ihn zugeklappt sieht
function setBlockValue(blockId, text) {
  el(blockId).querySelector('.diary-block-value').textContent = text ? `· ${text}` : '';
}

function updateSummaries() {
  const cutText = (text, max) => ([...text].length > max ? `${[...text].slice(0, max).join('')} …` : text);
  const deckSelect = el('diary-deck');
  setBlockValue('diary-block-place', el('diary-place').value.trim());
  setBlockValue('diary-block-deck', deckSelect.value ? deckSelect.selectedOptions[0]?.textContent : '');
  setBlockValue('diary-block-matches', recordText(formMatches));
  setBlockValue('diary-block-placement', el('diary-placement').value.trim());
  setBlockValue('diary-block-source', linkedSource() ? (el('diary-source-kind').value.trim() || 'Herkunft') : '');
  setBlockValue('diary-block-note', cutText(el('diary-note').value.trim(), 25));
}

// --- Deck ---

function fillDeckSelect() {
  const { entry, decks } = current;
  const options = sortDecks(decks).map((deck) => ({ value: deck.id, label: deck.name }));
  // Das Deck von damals ist inzwischen gelöscht: trotzdem anzeigen, der Stand bleibt erhalten
  if (entry.deck_id && !decks.some((d) => d.id === entry.deck_id)) {
    options.unshift({ value: entry.deck_id, label: `${entry.deck_snapshot?.name ?? 'Deck'} (gelöscht)` });
  }
  fillSelect(el('diary-deck'), 'Kein Deck', options);
  el('diary-deck').value = entry.deck_id ?? '';
}

// Hinweis unter der Deck-Auswahl: Was passiert beim Speichern?
function renderDeckBlock() {
  const { entry } = current;
  const selected = el('diary-deck').value;
  const hint = el('diary-deck-hint');
  if (selected !== (entry.deck_id ?? '')) {
    hint.textContent = selected
      ? 'Beim Speichern wird der aktuelle Stand dieses Decks im Eintrag eingefroren.'
      : 'Beim Speichern wird das Deck aus dem Eintrag entfernt.';
  } else {
    hint.textContent = entry.deck_snapshot ? `Eingefroren: ${snapshotInfoText(entry.deck_snapshot)}` : '';
  }
}

// "+2 Druid, −1 Fireball und 3 weitere"
function diffText(diff, cardsById) {
  const MAX_SHOWN = 6;
  const sorted = [...diff].sort((a, b) => b.delta - a.delta);
  const texts = sorted.slice(0, MAX_SHOWN).map((d) =>
    `${d.delta > 0 ? '+' : '−'}${Math.abs(d.delta)} ${cardsById.get(d.card_id)?.name ?? d.card_id}`);
  const rest = sorted.length - MAX_SHOWN;
  return texts.join(', ') + (rest > 0 ? ` und ${rest} weitere` : '');
}

// --- Matches ---

function renderMatches() {
  const list = el('diary-matches');
  list.replaceChildren(...formMatches.map((match, index) => {
    const item = make('li', 'diary-match');

    // Ergebnis: drei Knöpfe S / N / U, der gewählte ist hervorgehoben
    const results = make('div', 'diary-result-buttons');
    results.setAttribute('role', 'group');
    results.setAttribute('aria-label', `Ergebnis Match ${index + 1}`);
    for (const result of MATCH_RESULTS) {
      const button = make('button', `diary-result diary-result-${result}`, MATCH_RESULT_SHORT[result]);
      button.type = 'button';
      button.title = MATCH_RESULT_LABELS[result];
      button.setAttribute('aria-label', MATCH_RESULT_LABELS[result]);
      button.setAttribute('aria-pressed', String(match.result === result));
      button.addEventListener('click', () => {
        formMatches[index].result = result;
        renderMatches();
      });
      results.append(button);
    }

    const opponent = make('input', 'diary-opponent');
    opponent.type = 'text';
    opponent.maxLength = MAX_OPPONENT_LENGTH;
    opponent.placeholder = 'Gegner (optional)';
    opponent.value = match.opponent;
    opponent.setAttribute('aria-label', `Gegner Match ${index + 1}`);
    opponent.addEventListener('input', () => { formMatches[index].opponent = opponent.value; });

    const remove = make('button', 'diary-match-remove', '✕');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Match ${index + 1} entfernen`);
    remove.addEventListener('click', () => {
      formMatches.splice(index, 1);
      renderMatches();
    });

    item.append(make('span', 'diary-match-number', `${index + 1}.`), results, opponent, remove);
    return item;
  }));
  document.querySelectorAll('[data-add-result]').forEach((button) => {
    button.disabled = formMatches.length >= MAX_DIARY_MATCHES;
  });
  updateSummaries();
}

// --- Karten aus diesem Eintrag (Herkunft) ---

// Vorschläge für die Art und Auswahl der Sets; Werte der verknüpften Quelle eintragen
function fillSourceSelect() {
  const { sources } = current;
  const kinds = kindSuggestions(sources);
  for (const suggestion of ['Booster-Display', 'Preis-Booster']) {
    if (!kinds.some((k) => k.toLocaleLowerCase('de') === suggestion.toLocaleLowerCase('de'))) kinds.push(suggestion);
  }
  el('diary-source-kind-options').replaceChildren(...kinds.map((kind) => {
    const option = document.createElement('option');
    option.value = kind;
    return option;
  }));
  const source = linkedSource();
  const options = [...cardData.setNames].map(([code, name]) => ({ value: code, label: name }));
  // Ein Set, das es in den Kartendaten nicht (mehr) gibt, trotzdem anzeigen statt still zu ändern
  if (source?.set_code && !cardData.setNames.has(source.set_code)) {
    options.push({ value: source.set_code, label: source.set_code });
  }
  fillSelect(el('diary-source-set'), 'Kein Set', options);
  el('diary-source-kind').value = source?.kind ?? '';
  el('diary-source-set').value = source?.set_code ?? '';
}

// Zustand des Bausteins: ohne Herkunft "Als Herkunft anlegen", mit Herkunft Infos und "entfernen"
function renderSourceBlock() {
  const source = linkedSource();
  el('diary-source-intro').hidden = Boolean(source);
  el('diary-source-create').hidden = Boolean(source);
  el('diary-source-remove').hidden = !source;
  const info = el('diary-source-info');
  if (!source) {
    info.replaceChildren();
    return;
  }
  const erfassen = erfassenLink(source);
  info.replaceChildren(`${sourceInfoText(source)}. Beim Erfassen wählst du „${source.name}“ als Herkunft. `, erfassen);
}

// Eintrag als Herkunft anlegen: Quelle mit Art und Set, Name und Datum aus dem Eintrag.
// Vorher das Formular speichern, damit Titel und Datum stimmen.
async function handleCreateSource() {
  const messageEl = el('diary-source-message');
  const unlock = lockButton(el('diary-source-create'), 'Lege an …');
  showMessage(messageEl, '');
  try {
    if (!(await saveEntry({ stay: true, quiet: true }))) return;
    const saved = await updateAndLink();
    current = { ...current, entry: saved, sources: await getSources() };
    fillSourceSelect();
    renderSourceBlock();
    updateSummaries();
    showMessage(messageEl, 'Als Herkunft angelegt.', 'success');
  } catch (error) {
    console.error('Herkunft konnte nicht angelegt werden:', error);
    showMessage(messageEl, error.message, 'error');
  } finally {
    unlock();
  }
}

const updateAndLink = () => createSourceForEntry(current.entry.id, {
  kind: el('diary-source-kind').value,
  set_code: el('diary-source-set').value,
});

// Herkunft entfernen: Die Quelle wird gelöscht, der Eintrag bleibt. Die Karten daraus
// bleiben in der Sammlung und bekommen "Herkunft unbekannt".
async function handleRemoveSource() {
  const source = linkedSource();
  if (!source) return;
  const count = current.copies.get(source.id) ?? 0;
  const cardsText = count === 0 ? '' : `\n\n${formatNumber(count)} ${count === 1 ? 'Karte hat' : 'Karten haben'} danach „Herkunft unbekannt“. Sie bleiben in deiner Sammlung.`;
  if (!window.confirm(`Diesen Eintrag nicht mehr als Herkunft verwenden?${cardsText}`)) return;
  const messageEl = el('diary-source-message');
  try {
    await deleteSource(source.id);
    window.dispatchEvent(new CustomEvent('sources-changed', { detail: { source: 'diary' } }));
    window.dispatchEvent(new CustomEvent('collection-changed', { detail: { source: 'diary' } }));
    const [entry, sources, collection] = await Promise.all([getDiaryEntry(current.entry.id), getSources(), getCollection()]);
    current = { ...current, entry, sources, collection, copies: copiesBySource(collection) };
    fillSourceSelect();
    renderSourceBlock();
    updateSummaries();
    showMessage(messageEl, 'Herkunft entfernt.', 'success');
  } catch (error) {
    console.error('Herkunft konnte nicht entfernt werden:', error);
    showMessage(messageEl, error.message, 'error');
  }
}

// --- Speichern und Löschen ---

function formFields() {
  return {
    entry_date: el('diary-date').value,
    title: el('diary-title').value,
    kind: pickedKind(el('diary-kind')),
    price: el('diary-price').value,
    place: el('diary-place').value,
    placement: el('diary-placement').value,
    note: el('diary-note').value,
    matches: formMatches,
    deck_id: el('diary-deck').value || null,
    // Art und Set der verknüpften Quelle (ohne Herkunft ignoriert)
    source_kind: el('diary-source-kind').value,
    source_set_code: el('diary-source-set').value,
  };
}

// Speichert das Formular. stay = true: im Formular bleiben (z. B. vor "Als Herkunft anlegen"),
// sonst geht es zurück zur Leseansicht. quiet = keine Erfolgsmeldung. Liefert true bei Erfolg.
async function saveEntry({ stay = false, quiet = false } = {}) {
  if (!current) return;
  const messageEl = el('diary-save-message');
  const unlock = lockButton(el('diary-save-button'), 'Speichere …');
  showMessage(messageEl, '');
  try {
    const saved = await updateDiaryEntry(current.entry.id, formFields());
    const [decks, sources] = await Promise.all([getDecks(), getSources()]);
    current = { ...current, entry: saved, decks, sources };
    if (stay) {
      fillDeckSelect();
      renderDeckBlock();
      renderSourceBlock();
      updateSummaries();
      if (!quiet) showMessage(messageEl, 'Gespeichert.', 'success');
    } else {
      location.hash = `#tagebuch/${encodeURIComponent(saved.id)}`;
    }
    return true;
  } catch (error) {
    console.error('Eintrag konnte nicht gespeichert werden:', error);
    showMessage(messageEl, `Speichern fehlgeschlagen: ${error.message}`, 'error');
    return false;
  } finally {
    unlock();
  }
}

async function handleDelete() {
  if (!current) return;
  const source = linkedSource();
  const count = source ? (current.copies.get(source.id) ?? 0) : 0;
  const sourceText = !source ? ''
    : count === 0 ? '\n\nDer Eintrag ist auch eine Herkunft; sie wird mit gelöscht.'
      : `\n\nDer Eintrag ist die Herkunft von ${formatNumber(count)} ${count === 1 ? 'Karte' : 'Karten'}. ` +
        'Sie bleiben in deiner Sammlung, ihre Herkunft ist danach „unbekannt“.';
  if (!window.confirm(`Eintrag „${current.entry.title}“ wirklich löschen?${sourceText}\n\nDas lässt sich nicht rückgängig machen.`)) {
    return;
  }
  try {
    await deleteDiaryEntry(current.entry.id);
    location.hash = '#tagebuch';
  } catch (error) {
    console.error('Eintrag konnte nicht gelöscht werden:', error);
    showMessage(el('diary-delete-message'), `Löschen fehlgeschlagen: ${error.message}`, 'error');
  }
}

// ===== Start =====

// Wird von app.js aufgerufen: #tagebuch, #tagebuch/<id> oder #tagebuch/<id>/bearbeiten
export function showDiaryView(id, sub) {
  if (id) {
    showEntry(id, sub === EDIT_PART ? 'edit' : 'read');
  } else {
    showList();
  }
}

const isVisible = () => !el('view-tagebuch').hidden;

export function initDiaryView() {
  el('diary-quick-date').value = todayIso();
  buildKindPicker(el('diary-quick-kind'));
  buildKindPicker(el('diary-kind'));
  el('diary-quick-form').addEventListener('submit', handleQuickSubmit);
  el('diary-form').addEventListener('submit', (event) => {
    event.preventDefault();
    saveEntry();
  });
  el('diary-delete-button').addEventListener('click', handleDelete);
  el('diary-deck').addEventListener('change', () => {
    renderDeckBlock();
    updateSummaries();
  });
  el('diary-source-create').addEventListener('click', handleCreateSource);
  el('diary-source-remove').addEventListener('click', handleRemoveSource);
  el('diary-source-kind').addEventListener('input', updateSummaries);
  ['diary-place', 'diary-placement', 'diary-note'].forEach((id) => el(id).addEventListener('input', updateSummaries));
  document.querySelectorAll('[data-add-result]').forEach((button) => {
    button.addEventListener('click', () => {
      if (formMatches.length >= MAX_DIARY_MATCHES) return;
      formMatches.push({ result: button.dataset.addResult, opponent: '' });
      renderMatches();
    });
  });

  // Änderungen von außen (Abgleich, Backup, An-/Abmeldung): Liste bzw. Leseansicht neu zeigen.
  // Ein offenes Formular wird nur bei Nutzerwechsel oder Backup verlassen, damit
  // ein Abgleich im Hintergrund keine Eingaben überschreibt.
  window.addEventListener('diary-changed', (event) => {
    if (!isVisible()) return;
    if (currentId === null) {
      showList();
    } else if (currentMode === 'read' && event.detail?.source === 'sync') {
      showEntry(currentId, 'read');
    } else if (event.detail?.source === 'auth' || event.detail?.source === 'backup') {
      location.hash = '#tagebuch';
    }
  });
  window.addEventListener('carddata-changed', () => {
    cardData = null;
  });
}
