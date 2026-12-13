// quickAddView.js – Reiter "Erfassen" in der Suche: einen Kartenstapel schnell eintragen.
// Set und Finish einmal wählen, dann nur noch Namen tippen und "+" (oder Enter).
// Daten kommen nur über storage.js, Suchen/Sortieren nur über logic/.

import {
  getAllCards, getAllPrintings, getCollection, getSources, changeQuantity, getMeta, setMeta,
} from '../storage.js';
import { sortSources } from '../logic/sources.js';
import { buildSearchEntries, getFilterOptions } from '../logic/filter.js';
import { parseQuickInput, findQuickMatches } from '../logic/quickAdd.js';
import { quantitiesByPrinting } from '../logic/stats.js';
import { make, printingLabel, productLabel } from './cardList.js';
import { fillSelect } from './ui.js';

const SETTINGS_KEY = 'quickAddSettings';   // gemerkte Auswahl { setCode, finish, sourceId } (in "meta")
const DEFAULT_FINISH = 'Standard';         // Vorauswahl, falls es diesen Wert in den Daten gibt
const SOURCE = 'quickadd';                 // Absender im Signal "collection-changed"
const HISTORY_SHOWN = 10;                  // so viele Einträge zeigt "Zuletzt erfasst"
let pendingSourceId = null;                // Herkunft, die beim ersten Laden gewählt werden soll

let entries = [];              // alle Karten, für die Suche aufbereitet
let quantities = new Map();    // printing_id → Anzahl in meiner Sammlung
let matches = [];              // aktuelle Treffer [{ entry, printings }]
let quantity = 1;              // Menge aus der Eingabe ("3 pathf" → 3)
let loaded = false;            // Daten schon geladen?
let loading = null;            // laufendes Laden (Promise), damit nicht doppelt geladen wird
let cardDataDirty = false;     // Kartendaten wurden neu importiert
let collectionDirty = false;   // Sammlung wurde anderswo geändert

// Verlauf dieser Sitzung, neueste Eingabe zuerst. Liegt nur im Arbeitsspeicher.
//   [{ id, printingId, cardName, label, amount, sourceId, sourceName }]
//   amount = tatsächlich hinzugefügte Menge, sourceId = Herkunft (null = unbekannt)
let history = [];
let nextHistoryId = 1;

const el = (id) => document.getElementById(id);
const isVisible = () => !el('quick-add-panel').hidden && !el('view-suche').hidden;

// ===== Daten laden =====

function loadData() {
  loading ??= (async () => {
    showStatus('Kartendaten werden geladen …');
    try {
      const [cards, printings, collection, settings, sources] = await Promise.all(
        [getAllCards(), getAllPrintings(), getCollection(), getMeta(SETTINGS_KEY), getSources()]);

      entries = buildSearchEntries(cards, printings);
      quantities = quantitiesByPrinting(collection);
      loaded = true;
      cardDataDirty = false;
      collectionDirty = false;

      if (entries.length === 0) {
        showEmptyState();
        return;
      }
      fillOptions(getFilterOptions(entries), settings ?? {});
      // Vorgemerkte Herkunft (z. B. "Karten erfassen" im Tagebuch) geht vor der gemerkten
      fillSourceOptions(sources, pendingSourceId ?? (settings ?? {}).sourceId);
      if (pendingSourceId) {
        pendingSourceId = null;
        markSourceSelect();
        saveSettings();
      }
      render();
    } catch (error) {
      console.error('Schnellerfassung: Daten konnten nicht geladen werden:', error);
      showStatus(`Fehler beim Laden der Kartendaten: ${error.message}`, 'error');
    } finally {
      loading = null;
    }
  })();
  return loading;
}

// Nur die Anzahlen neu laden (z. B. nach Änderungen in einer anderen Ansicht)
async function reloadQuantities() {
  try {
    quantities = quantitiesByPrinting(await getCollection());
    collectionDirty = false;
    render();
  } catch (error) {
    console.error('Schnellerfassung: Sammlung konnte nicht geladen werden:', error);
    showStatus(`Fehler beim Laden der Sammlung: ${error.message}`, 'error');
  }
}

// ===== Set und Finish =====

// Füllt die Auswahllisten. Eine gemerkte Auswahl wird übernommen, wenn es sie noch gibt.
function fillOptions({ sets, finishes }, settings) {
  const setSelect = el('quick-add-set');
  const finishSelect = el('quick-add-finish');

  fillSelect(setSelect, 'Alle Sets', sets.map((set) => ({ value: set.code, label: set.name })));
  fillSelect(finishSelect, null, finishes.map((finish) => ({ value: finish, label: finish })));

  if (settings.setCode && sets.some((set) => set.code === settings.setCode)) {
    setSelect.value = settings.setCode;
  }
  const wantedFinish = settings.finish ?? DEFAULT_FINISH;
  if (finishes.includes(wantedFinish)) finishSelect.value = wantedFinish;
}

// Auswahl "Herkunft": unbekannt oder eine meiner Quellen (neueste zuerst).
//   wantedId = gemerkte Quelle; gibt es sie nicht mehr, gilt "unbekannt"
function fillSourceOptions(sources, wantedId = el('quick-add-source').value) {
  const select = el('quick-add-source');
  fillSelect(select, 'Herkunft: unbekannt',
    sortSources(sources).map((source) => ({ value: source.id, label: `Herkunft: ${source.name}` })));
  if (wantedId && sources.some((source) => source.id === wantedId)) select.value = wantedId;
  markSourceSelect();
}

// Aktive Quelle farbig hervorheben, damit man sie beim Erfassen nicht übersieht
function markSourceSelect() {
  el('quick-add-source').classList.toggle('is-active', el('quick-add-source').value !== '');
}

// Quellen neu laden (angelegt, gelöscht, Abgleich, anderer Nutzer)
async function reloadSources() {
  try {
    fillSourceOptions(await getSources());
  } catch (error) {
    console.error('Schnellerfassung: Quellen konnten nicht geladen werden:', error);
    showStatus(`Fehler beim Laden der Quellen: ${error.message}`, 'error');
  }
}

// Gewählte Herkunft: { id, name } (id null = unbekannt)
function currentSource() {
  const select = el('quick-add-source');
  return select.value
    ? { id: select.value, name: select.selectedOptions[0].textContent.replace(/^Herkunft: /, '') }
    : { id: null, name: null };
}

function saveSettings() {
  setMeta(SETTINGS_KEY, {
    setCode: el('quick-add-set').value,
    finish: el('quick-add-finish').value,
    sourceId: el('quick-add-source').value,
  }).catch((error) => console.error('Auswahl konnte nicht gemerkt werden:', error));
}

// ===== Trefferliste =====

function render() {
  if (!loaded || entries.length === 0) return;

  const parsed = parseQuickInput(el('quick-add-query').value, entries);
  quantity = parsed.quantity;
  matches = findQuickMatches(entries, parsed.query, {
    setCode: el('quick-add-set').value,
    finish: el('quick-add-finish').value,
  });

  // Enter fügt den obersten Treffer hinzu, wenn es dafür genau einen Druck gibt
  const enterTarget = matches[0]?.printings.length === 1 ? matches[0] : null;
  el('quick-add-results').replaceChildren(
    ...matches.map((match) => renderMatch(match, match === enterTarget)));

  if (!parsed.query) {
    showStatus('Kartennamen tippen, dann + oder Enter. Eine Zahl davor („3 pathf“) fügt mehrere hinzu.');
  } else if (matches.length === 0) {
    showStatus(`Keine Karte gefunden in: ${selectionLabel()}.`);
  } else {
    showStatus(quantity > 1 ? `Anzahl: ${quantity} Stück pro Tipp auf +` : '');
  }
}

// Beschreibt die Auswahl, z. B. "Beta · Standard" oder "alle Sets · Foil"
function selectionLabel() {
  const setSelect = el('quick-add-set');
  const setName = setSelect.value ? setSelect.selectedOptions[0].textContent : 'alle Sets';
  return `${setName} · ${el('quick-add-finish').value}`;
}

// Eine Trefferzeile: Name, Seltenheit, Besitz und ein oder mehrere "+".
//   isEnterTarget = diese Zeile wird mit Enter hinzugefügt (wird hervorgehoben)
function renderMatch({ entry, printings }, isEnterTarget) {
  const row = make('li', isEnterTarget ? 'quick-row is-enter-target' : 'quick-row');
  const info = make('div', 'quick-info');
  info.append(make('div', 'quick-name', entry.card.name));

  const buttons = make('div', 'quick-buttons');
  if (printings.length === 1) {
    // Der Normalfall: genau ein Druck → ein großes "+"
    const [printing] = printings;
    const owned = quantities.get(printing.id) ?? 0;
    // Bei "Alle Sets" das Set nennen, damit klar ist, wohin die Karte gebucht wird
    const setName = el('quick-add-set').value ? null : printing.set_name;
    info.append(make('div', 'quick-sub',
      [entry.card.rarity, setName, owned > 0 ? `habe ${owned}` : 'noch keine'].filter(Boolean).join(' · ')));
    buttons.append(renderPlusButton(entry, printing, '+',
      `${entry.card.name} hinzufügen (${printingLabel(printing)})`));
  } else {
    // Mehrere Drucke (alle Sets, Varianten, Precon …): ein beschrifteter Button je Druck
    if (entry.card.rarity) info.append(make('div', 'quick-sub', entry.card.rarity));
    for (const printing of printings) {
      const owned = quantities.get(printing.id) ?? 0;
      const label = shortPrintingLabel(printing, printings);
      const button = renderPlusButton(entry, printing, `+ ${label}`,
        `${entry.card.name} hinzufügen (${printingLabel(printing)}), habe ${owned}`);
      button.classList.add('quick-plus-labeled');
      if (owned > 0) button.append(make('span', 'quick-owned', ` ${owned}`));
      buttons.append(button);
    }
  }

  row.append(info, buttons);
  return row;
}

// Kurze Beschriftung eines Drucks: nur was ihn von den anderen Drucken der Zeile unterscheidet.
// Set nur, wenn "Alle Sets" gewählt ist. Produkt nur, wenn die Drucke aus verschiedenen
// Produkten stammen und dieser nicht aus einem normalen Booster.
//   printings = alle Drucke dieser Trefferzeile
function shortPrintingLabel(printing, printings) {
  const productsDiffer = printings.some((p) => p.product !== printing.product);
  const parts = [
    el('quick-add-set').value ? null : printing.set_name,
    printing.variant,
    productsDiffer && printing.product && printing.product !== 'Booster'
      ? productLabel(printing.product) : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : printingLabel(printing);
}

function renderPlusButton(entry, printing, text, ariaLabel) {
  const button = make('button', 'quick-plus', text);
  button.type = 'button';
  button.setAttribute('aria-label', ariaLabel);
  keepKeyboardOpen(button);
  button.addEventListener('click', () => addPrinting(entry, printing));
  return button;
}

// Normalerweise nimmt ein angetippter Button dem Eingabefeld den Fokus, und Android schließt
// die Tastatur. preventDefault() beim Herunterdrücken verhindert den Fokuswechsel;
// das "click" kommt trotzdem an.
function keepKeyboardOpen(button) {
  button.addEventListener('pointerdown', (event) => event.preventDefault());
  button.addEventListener('mousedown', (event) => event.preventDefault());
}

// ===== Hinzufügen =====

async function addPrinting(entry, printing) {
  const input = el('quick-add-query');
  const amount = quantity;
  const before = quantities.get(printing.id) ?? 0;
  const source = currentSource();
  try {
    const after = await changeQuantity(printing.id, amount, { sourceId: source.id });
    if (after === 0) {
      quantities.delete(printing.id);
    } else {
      quantities.set(printing.id, after);
    }
    const added = after - before;   // kann an der Höchstzahl kleiner sein als gewünscht
    if (added > 0) {
      history.unshift({
        id: nextHistoryId++,
        printingId: printing.id,
        cardName: entry.card.name,
        label: printingLabel(printing),
        amount: added,
        sourceId: source.id,
        sourceName: source.name,
      });
    }

    // Feld leeren und bereit für die nächste Karte
    input.value = '';
    input.focus();
    render();
    renderHistory();

    const into = source.name ? ` → ${source.name}` : '';
    showFeedback(`+${added} ${entry.card.name} (${printingLabel(printing)})${into} – jetzt ${after}`);
    navigator.vibrate?.(30);   // kurzes Vibrieren als Bestätigung (wo vorhanden)
    window.dispatchEvent(new CustomEvent('collection-changed', { detail: { source: SOURCE } }));
  } catch (error) {
    console.error('Schnellerfassung: Speichern fehlgeschlagen:', error);
    showFeedback(`Speichern fehlgeschlagen: ${error.message}`, 'error');
  }
}

// ===== Verlauf "Zuletzt erfasst" =====

function renderHistory() {
  el('quick-history').hidden = history.length === 0;
  const total = history.reduce((sum, item) => sum + item.amount, 0);
  el('quick-history-count').textContent =
    `In dieser Sitzung: ${total.toLocaleString('de-DE')} ${total === 1 ? 'Karte' : 'Karten'}`;
  el('quick-history-list').replaceChildren(...history.slice(0, HISTORY_SHOWN).map(renderHistoryItem));
}

function renderHistoryItem(item) {
  const row = make('li', 'quick-row');
  const info = make('div', 'quick-info');
  info.append(
    make('div', 'quick-name', `+${item.amount} ${item.cardName}`),
    make('div', 'quick-sub', [item.label, item.sourceName].filter(Boolean).join(' · '))
  );

  const undoButton = make('button', 'quick-undo', 'Rückgängig');
  undoButton.type = 'button';
  undoButton.setAttribute('aria-label', `Rückgängig: +${item.amount} ${item.cardName} (${item.label})`);
  keepKeyboardOpen(undoButton);
  undoButton.addEventListener('click', () => undo(item, undoButton));

  row.append(info, undoButton);
  return row;
}

// Nimmt eine Eingabe zurück: zieht genau die damals hinzugefügte Menge wieder ab.
async function undo(item, button) {
  button.disabled = true;   // Doppeltipp würde sonst doppelt abziehen
  try {
    // Genau aus der Herkunft abziehen, in die damals gebucht wurde
    const after = await changeQuantity(item.printingId, -item.amount, { sourceId: item.sourceId ?? null });
    if (after === 0) {
      quantities.delete(item.printingId);
    } else {
      quantities.set(item.printingId, after);
    }
    history = history.filter((other) => other !== item);
    render();
    renderHistory();
    showFeedback(`Zurückgenommen: −${item.amount} ${item.cardName} (${item.label}) – jetzt ${after}`);
    window.dispatchEvent(new CustomEvent('collection-changed', { detail: { source: SOURCE } }));
  } catch (error) {
    console.error('Schnellerfassung: Rückgängig fehlgeschlagen:', error);
    showFeedback(`Rückgängig fehlgeschlagen: ${error.message}`, 'error');
    button.disabled = false;
  }
}

// Enter-Taste (Formular abgeschickt): obersten Treffer hinzufügen, wenn er eindeutig ist
function onSubmit(event) {
  event.preventDefault();   // Seite nicht neu laden
  const [first] = matches;
  if (!first) {
    showFeedback(el('quick-add-query').value.trim() ? 'Kein Treffer zum Hinzufügen.' : '', 'error');
  } else if (first.printings.length > 1) {
    showFeedback(`${first.entry.card.name}: mehrere Drucke – bitte den passenden antippen.`, 'error');
  } else {
    addPrinting(first.entry, first.printings[0]);
  }
}

// ===== Meldungen =====

function showStatus(text, type = '') {
  const status = el('quick-add-status');
  status.classList.toggle('error', type === 'error');
  status.textContent = text;
}

function showFeedback(text, type = 'success') {
  const feedback = el('quick-add-feedback');
  feedback.classList.toggle('error', type === 'error');
  feedback.classList.toggle('success', type !== 'error');
  feedback.textContent = text;
}

// Noch keine Kartendaten: Hinweis mit Link zu den Einstellungen
function showEmptyState() {
  const link = make('a', '', 'Einstellungen');
  link.href = '#einstellungen';
  const status = el('quick-add-status');
  status.classList.remove('error');
  status.replaceChildren('Noch keine Kartendaten vorhanden. Lade sie in den ', link, '.');
  el('quick-add-results').replaceChildren();
}

// ===== Start und Anzeigen =====

// Wird von searchView.js aufgerufen, wenn der Reiter "Erfassen" sichtbar wird.
export function showQuickAddView() {
  if (!loaded || cardDataDirty) {
    loadData();
  } else if (collectionDirty) {
    reloadQuantities();
  }
  // Gleich lostippen können (öffnet auf dem Handy meist auch die Tastatur)
  el('quick-add-query').focus();
}

export function initQuickAddView() {
  el('quick-add-form').addEventListener('submit', onSubmit);
  el('quick-add-query').addEventListener('input', render);
  for (const id of ['quick-add-set', 'quick-add-finish']) {
    el(id).addEventListener('change', () => {
      saveSettings();
      render();
    });
  }
  el('quick-add-source').addEventListener('change', () => {
    markSourceSelect();
    saveSettings();
  });

  // Quellen geändert (angelegt, umbenannt, gelöscht, Abgleich): Auswahl auffrischen
  window.addEventListener('sources-changed', async (event) => {
    if (!loaded) {
      // Reiter noch nie geöffnet: Auswahl fürs erste Laden vormerken
      if (event.detail?.selectId) pendingSourceId = event.detail.selectId;
      return;
    }
    await reloadSources();
    // Neue Quelle über "+ Neue Quelle" aus diesem Reiter angelegt → gleich auswählen
    const selectId = event.detail?.selectId;
    if (selectId && [...el('quick-add-source').options].some((o) => o.value === selectId)) {
      el('quick-add-source').value = selectId;
      markSourceSelect();
      saveSettings();
    }
  });

  // Kartendaten neu importiert: beim nächsten Anzeigen (oder sofort, wenn sichtbar) neu laden
  window.addEventListener('carddata-changed', () => {
    cardDataDirty = true;
    if (isVisible()) loadData();
  });

  // Sammlung geändert. Eigene Änderungen sind schon angezeigt.
  window.addEventListener('collection-changed', (event) => {
    if (event.detail?.source === SOURCE) return;
    // An-/Abmeldung: Jetzt gilt eine andere Sammlung. Den Verlauf leeren, sonst würde
    // "Rückgängig" in dieser anderen Sammlung abziehen.
    if (event.detail?.source === 'auth' && history.length > 0) {
      history = [];
      renderHistory();
    }
    // Anderer Nutzer = andere Quellen
    if (event.detail?.source === 'auth' && loaded) reloadSources();
    if (!loaded) return;
    if (isVisible()) {
      reloadQuantities();
    } else {
      collectionDirty = true;
    }
  });
}
