// settingsView.js – Darstellung der Ansicht "Einstellungen".
// Holt Daten nur über storage.js, weiß also nicht, wo sie liegen.

import { countCardData, getMeta, setMeta, requestPersistentStorage, updatePrices, getPrices } from '../storage.js';
import { importCardData } from '../cardImport.js';
import { exportBackup, prepareImport, applyImport } from '../backup.js';
import { showMessage, lockButton } from './ui.js';
import { initAccountView } from './accountView.js';
import { IMAGE_CREDIT } from '../cardImages.js';

const el = (id) => document.getElementById(id);

// Zahlen mit Tausenderpunkt anzeigen (1169 → "1.169")
const formatNumber = (n) => n.toLocaleString('de-DE');
const formatDate = (iso) => new Date(iso).toLocaleString('de-DE');
// "1 Exemplar" / "3 Exemplare"; nach "mit" braucht es den Dativ: "mit 3 Exemplaren"
const copiesText = (n) => `${formatNumber(n)} ${n === 1 ? 'Exemplar' : 'Exemplare'}`;
const copiesTextDative = (n) => `${formatNumber(n)} ${n === 1 ? 'Exemplar' : 'Exemplaren'}`;
const decksText = (n) => `${formatNumber(n)} ${n === 1 ? 'Deck' : 'Decks'}`;

// ===== Kartendaten =====

// Zeigt an, wie viele Kartendaten gespeichert sind und wann sie geladen wurden.
export async function refreshCardDataStatus() {
  const statusEl = el('card-data-status');
  statusEl.classList.remove('error');
  statusEl.textContent = 'Wird geladen …';

  try {
    const counts = await countCardData();
    const importedAt = await getMeta('cardsImportedAt');

    const dateText = importedAt ? `Stand: ${formatDate(importedAt)}` : 'Noch keine Kartendaten geladen.';
    statusEl.textContent =
      `${formatNumber(counts.cards)} Karten, ${formatNumber(counts.printings)} Drucke. ${dateText}`;

    // Beschriftung passend zum Zustand: erstes Laden oder Aktualisieren
    el('import-button').textContent = counts.cards > 0 ? 'Kartendaten aktualisieren' : 'Kartendaten laden';
  } catch (error) {
    // Keine stillen Fehler: Meldung sichtbar anzeigen und in der Konsole protokollieren
    console.error('Kartendaten-Status konnte nicht gelesen werden:', error);
    statusEl.classList.add('error');
    statusEl.textContent = `Fehler beim Lesen der Datenbank: ${error.message}`;
  }
}

// ===== Kartenpreise =====

// Nur das Datum, z. B. "18.12.2026"
const formatDay = (iso) => new Date(iso).toLocaleDateString('de-DE');

// Zeigt an, für wie viele Drucke Preise gespeichert sind und von wann sie stammen.
async function refreshPriceStatus() {
  const statusEl = el('price-status');
  statusEl.classList.remove('error');
  try {
    const prices = await getPrices();
    if (!prices) {
      statusEl.textContent = 'Noch keine Preise geladen.';
      el('price-button').textContent = 'Preise laden';
      return;
    }
    const dateText = prices.date ? `Stand bei Cardmarket: ${formatDay(prices.date)}` : 'Stand unbekannt';
    statusEl.textContent = `Preise für ${formatNumber(prices.byPrinting.size)} Drucke. ${dateText}.`;
    el('price-button').textContent = 'Preise aktualisieren';
  } catch (error) {
    console.error('Preis-Status konnte nicht gelesen werden:', error);
    statusEl.classList.add('error');
    statusEl.textContent = `Fehler beim Lesen der Datenbank: ${error.message}`;
  }
}

// Klick auf "Preise laden": Preise holen, zuordnen, speichern und das Ergebnis anzeigen.
async function handlePriceClick() {
  const messageEl = el('price-message');
  const unlock = lockButton(el('price-button'), 'Lade Preise …');
  showMessage(messageEl, '');
  try {
    const result = await updatePrices();
    showMessage(messageEl, `Fertig: Preise für ${formatNumber(result.matched)} von ` +
      `${formatNumber(result.total)} Drucken. Für die übrigen hat Cardmarket gerade keinen Preis ` +
      'oder führt sie nicht einzeln.', 'success');
    // Signal an andere Ansichten: Preise haben sich geändert
    window.dispatchEvent(new CustomEvent('prices-changed'));
  } catch (error) {
    console.error('Preise konnten nicht geladen werden:', error);
    showMessage(messageEl, `${error.message} Deine bisherigen Preise sind unverändert.`, 'error');
  } finally {
    unlock();
    refreshPriceStatus();
  }
}

// Klick auf "Kartendaten laden": Import starten und Ergebnis anzeigen.
async function handleCardImportClick() {
  const messageEl = el('import-message');
  // Ladezustand: Button sperren, damit ein Doppeltipp keine zweite Anfrage auslöst
  const unlock = lockButton(el('import-button'), 'Lade Kartendaten …');
  showMessage(messageEl, '');

  try {
    const result = await importCardData();

    let text = `Fertig: ${formatNumber(result.cardCount)} Karten und ` +
      `${formatNumber(result.printingCount)} Drucke gespeichert.`;
    if (result.skipped > 0) {
      text += ` ${formatNumber(result.skipped)} fehlerhafte Einträge wurden übersprungen.`;
    }
    text += ` Bilder für ${formatNumber(result.imageCount)} Drucke.`;
    if (result.imageError) {
      // Kein stiller Fehler: Karten sind gespeichert, nur die Bilder-Zuordnung ist nicht aktuell
      text += ` Bilder konnten nicht aktualisiert werden: ${result.imageError}`;
    }
    showMessage(messageEl, text, result.imageError ? 'error' : 'success');

    // Signal an andere Ansichten (z. B. Suche): Kartendaten haben sich geändert
    window.dispatchEvent(new CustomEvent('carddata-changed'));
  } catch (error) {
    console.error('Import der Kartendaten fehlgeschlagen:', error);
    showMessage(messageEl, `${error.message} Deine bisherigen Kartendaten sind unverändert.`, 'error');
  } finally {
    // finally läuft immer, egal ob Erfolg oder Fehler
    unlock();
    refreshCardDataStatus(); // setzt auch die Button-Beschriftung neu
  }
}

// ===== Sammlung sichern (Export/Import) =====

async function showLastExport() {
  try {
    const lastExportAt = await getMeta('lastExportAt');
    el('last-export').textContent = lastExportAt
      ? `Letztes Backup: ${formatDate(lastExportAt)}`
      : 'Noch kein Backup erstellt.';
  } catch (error) {
    console.error('Datum des letzten Backups nicht lesbar:', error);
    el('last-export').textContent = '';
  }
}

// Bietet einen Text als Datei zum Herunterladen an.
// Trick: unsichtbaren Link mit "download"-Attribut erzeugen und anklicken.
function downloadFile(text, filename) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  // Die temporäre Adresse etwas später freigeben, damit der Download sicher startet
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function handleExportClick() {
  const messageEl = el('backup-message');
  const unlock = lockButton(el('export-button'), 'Exportiere …');
  showMessage(messageEl, '');

  try {
    const result = await exportBackup();
    downloadFile(result.text, result.filename);
    showMessage(messageEl,
      `Backup erstellt: ${result.filename} (${copiesText(result.copies)}, ${decksText(result.deckCount)}). ` +
      'Am Handy findest du die Datei im Download-Ordner.', 'success');
    showLastExport();
  } catch (error) {
    console.error('Export fehlgeschlagen:', error);
    showMessage(messageEl, `Export fehlgeschlagen: ${error.message}`, 'error');
  } finally {
    unlock();
  }
}

// Baut den Text für die Rückfrage vor dem Import.
function buildConfirmText(preview) {
  const from = preview.exportedAt ? ` vom ${formatDate(preview.exportedAt)}` : '';
  const hasDecks = preview.decks !== null;   // null = altes Backup ohne Decks
  const lines = hasDecks
    ? [
      `Backup${from} mit ${copiesTextDative(preview.copies)} und ${decksText(preview.decks.length)} laden?`,
      '',
      `Deine aktuelle Sammlung (${copiesText(preview.currentCopies)}) und deine Decks ` +
        `(${formatNumber(preview.currentDeckCount)}) werden dabei ERSETZT.`,
    ]
    : [
      `Backup${from} mit ${copiesTextDative(preview.copies)} laden?`,
      '',
      `Deine aktuelle Sammlung (${copiesText(preview.currentCopies)}) wird dabei ERSETZT.`,
      'Das Backup ist älter und enthält keine Decks. Deine Decks bleiben, wie sie sind.',
    ];
  // Quellen (Herkunft der Karten): ab Backup-Version 3 dabei, sonst bleiben sie
  if (preview.sources !== null) {
    lines.push('', `Deine Quellen (${formatNumber(preview.currentSourceCount)}) werden durch die ` +
      `${formatNumber(preview.sources.length)} Quellen aus dem Backup ersetzt.`);
  } else if (preview.currentSourceCount > 0) {
    lines.push('', 'Das Backup enthält keine Quellen. Deine Quellen bleiben, die Karten daraus ' +
      'haben danach „Herkunft unbekannt“.');
  }
  // Schlagworte: ab Backup-Version 4 dabei, sonst bleiben sie
  if (preview.cardTags !== null) {
    lines.push('', `Deine Schlagworte (${formatNumber(preview.currentTagCardCount)} Karten) werden durch die ` +
      `aus dem Backup (${formatNumber(preview.cardTags.length)} Karten) ersetzt.`);
  }
  // Tagebuch: ab Backup-Version 5 dabei, sonst bleibt es
  if (preview.diary !== null) {
    lines.push('', `Dein Tagebuch (${formatNumber(preview.currentDiaryCount)} Einträge) wird durch die ` +
      `${formatNumber(preview.diary.length)} Einträge aus dem Backup ersetzt.`);
  } else if (preview.currentDiaryCount > 0) {
    lines.push('', 'Das Backup enthält kein Tagebuch. Dein Tagebuch bleibt, wie es ist.');
  }
  // Tische: ab Backup-Version 6 dabei, sonst bleiben sie
  if (preview.tables !== null) {
    lines.push('', `Deine Tische (${formatNumber(preview.currentTableCount)}) werden durch die ` +
      `${formatNumber(preview.tables.length)} aus dem Backup ersetzt.`);
  }
  if (preview.invalidTableCount > 0) {
    lines.push('', `${formatNumber(preview.invalidTableCount)} fehlerhafte Tische werden übersprungen.`);
  }
  if (preview.invalidDiaryCount > 0) {
    lines.push('', `${formatNumber(preview.invalidDiaryCount)} fehlerhafte Tagebuch-Einträge werden übersprungen.`);
  }
  if (preview.invalidTagCount > 0) {
    lines.push('', `${formatNumber(preview.invalidTagCount)} fehlerhafte Schlagwort-Einträge werden übersprungen.`);
  }
  if (preview.invalidSourceCount > 0) {
    lines.push('', `${formatNumber(preview.invalidSourceCount)} fehlerhafte Quellen werden übersprungen.`);
  }
  if (preview.entries.length === 0) {
    lines.push('', 'Achtung: Das Backup enthält keine Karten. Deine Sammlung ist danach leer.');
  }
  if (hasDecks && preview.decks.length === 0 && preview.currentDeckCount > 0) {
    lines.push('', 'Achtung: Das Backup enthält keine Decks. Du hast danach keine Decks mehr.');
  }
  if (preview.invalidCount > 0) {
    lines.push('', `${formatNumber(preview.invalidCount)} fehlerhafte Einträge werden übersprungen.`);
  }
  if (preview.invalidDeckCount > 0) {
    lines.push('', `${decksText(preview.invalidDeckCount)} mit Fehlern werden übersprungen.`);
  }
  if (preview.unknownCount > 0) {
    lines.push('', `${formatNumber(preview.unknownCount)} Einträge gehören zu Drucken, die in deinen ` +
      'Kartendaten fehlen. Sie werden trotzdem übernommen.');
  }
  return lines.join('\n');
}

// Eine Datei wurde ausgewählt: prüfen, nachfragen, importieren.
async function handleFileSelected(event) {
  const input = event.target;
  const file = input.files[0];
  // Feld zurücksetzen, damit dieselbe Datei später erneut gewählt werden kann
  input.value = '';
  if (!file) return;

  const messageEl = el('backup-message');
  const unlock = lockButton(el('import-backup-button'), 'Prüfe Datei …');
  showMessage(messageEl, '');

  try {
    const preview = await prepareImport(file);

    // Datei hatte Einträge oder Decks, aber nichts davon war brauchbar → nicht alles leeren
    const nothingUsable = preview.entries.length === 0 && (preview.decks?.length ?? 0) === 0;
    if (nothingUsable && (preview.invalidCount > 0 || preview.invalidDeckCount > 0)) {
      throw new Error('Die Datei enthält keinen gültigen Eintrag.');
    }

    // confirm() = eingebautes Ja/Nein-Fenster des Browsers
    if (!window.confirm(buildConfirmText(preview))) {
      showMessage(messageEl, 'Import abgebrochen. Nichts wurde geändert.');
      return;
    }

    await applyImport(preview);
    const loaded = preview.decks !== null
      ? `${copiesText(preview.copies)} und ${decksText(preview.decks.length)}`
      : copiesText(preview.copies);
    showMessage(messageEl, `Import fertig: ${loaded} geladen.`, 'success');
    // Signal an andere Ansichten: Sammlung (und Decks) haben sich geändert
    window.dispatchEvent(new CustomEvent('collection-changed', { detail: { source: 'backup' } }));
    if (preview.decks !== null) {
      window.dispatchEvent(new CustomEvent('decks-changed', { detail: { source: 'backup' } }));
    }
    window.dispatchEvent(new CustomEvent('sources-changed', { detail: { source: 'backup' } }));
    window.dispatchEvent(new CustomEvent('card-tags-changed', { detail: { source: 'backup' } }));
    window.dispatchEvent(new CustomEvent('diary-changed', { detail: { source: 'backup' } }));
    window.dispatchEvent(new CustomEvent('tables-changed', { detail: { source: 'backup' } }));
  } catch (error) {
    console.error('Import der Sammlung fehlgeschlagen:', error);
    showMessage(messageEl, `${error.message} Nichts wurde geändert.`, 'error');
  } finally {
    unlock();
  }
}

// ===== Dauerhafter Speicher =====

// Fragt nach dauerhaftem Speicher und zeigt das Ergebnis an.
async function showStorageStatus() {
  const statusEl = el('storage-status');
  try {
    const persistent = await requestPersistentStorage();
    statusEl.textContent = persistent
      ? 'Dauerhaft: Der Browser löscht die Daten nicht bei Speichermangel.'
      : 'Nicht dauerhaft: Der Browser darf die Daten bei Speichermangel löschen. ' +
        'Installiere die App (Browser-Menü → „App installieren“) und mach regelmäßig ein Backup.';
  } catch (error) {
    console.error('Speicherstatus konnte nicht abgefragt werden:', error);
    statusEl.classList.add('error');
    statusEl.textContent = `Fehler: ${error.message}`;
  }
}

// ===== Offline-Modus =====

// Zeigt, ob der Service Worker angemeldet werden konnte.
async function showOfflineStatus(serviceWorkerReady) {
  const statusEl = el('offline-status');
  try {
    await serviceWorkerReady;
    statusEl.classList.remove('error');
    statusEl.textContent = 'Offline-Modus aktiv: Die App funktioniert auch ohne Internet.';
  } catch (error) {
    console.error('Service Worker konnte nicht angemeldet werden:', error);
    statusEl.classList.add('error');
    statusEl.textContent = `Offline-Modus nicht verfügbar: ${error.message}`;
  }
}

// ===== Start =====

// Wird einmal beim Start der App aufgerufen.
// serviceWorkerReady = Promise aus registerServiceWorker() (pwa.js)
// ===== Anzeige =====

// Schalter "Vorschaubilder in Kartenlisten": Die Klasse no-list-thumbs am <html>-Element
// blendet die Bilder per CSS aus (siehe .no-list-thumbs in style.css). Gespeichert wird
// die Wahl pro Gerät unter "listThumbs" (fehlt = an).
async function initListThumbsToggle() {
  const toggle = el('list-thumbs-toggle');
  const apply = (on) => {
    toggle.checked = on;
    document.documentElement.classList.toggle('no-list-thumbs', !on);
  };
  try {
    apply((await getMeta('listThumbs')) !== false);
  } catch (error) {
    console.error('Einstellung „Vorschaubilder“ konnte nicht gelesen werden:', error);
    apply(true);
  }
  toggle.addEventListener('change', async () => {
    apply(toggle.checked);
    showMessage(el('display-message'), '');
    try {
      await setMeta('listThumbs', toggle.checked);
    } catch (error) {
      console.error('Einstellung „Vorschaubilder“ konnte nicht gespeichert werden:', error);
      showMessage(el('display-message'), `Nicht gespeichert, gilt nur bis zum Neustart: ${error.message}`, 'error');
    }
  });
}

export function initSettingsView(serviceWorkerReady) {
  el('image-credit').textContent = IMAGE_CREDIT;
  el('import-button').addEventListener('click', handleCardImportClick);
  el('price-button').addEventListener('click', handlePriceClick);
  el('export-button').addEventListener('click', handleExportClick);
  // Der sichtbare Button öffnet das unsichtbare Datei-Feld
  el('import-backup-button').addEventListener('click', () => el('import-file').click());
  el('import-file').addEventListener('change', handleFileSelected);

  initListThumbsToggle();
  refreshCardDataStatus();
  refreshPriceStatus();
  showLastExport();
  showStorageStatus();
  showOfflineStatus(serviceWorkerReady);

  // Bereich "Online": Server-Status und Anmeldung
  initAccountView();
}
