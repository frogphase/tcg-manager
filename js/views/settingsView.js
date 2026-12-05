// settingsView.js – Darstellung der Ansicht "Einstellungen".
// Holt Daten nur über storage.js, weiß also nicht, wo sie liegen.

import { countCardData, getMeta, requestPersistentStorage } from '../storage.js';
import { importCardData } from '../cardImport.js';

// Zahlen mit Tausenderpunkt anzeigen (1169 → "1.169")
const formatNumber = (n) => n.toLocaleString('de-DE');

// Zeigt an, wie viele Kartendaten gespeichert sind und wann sie geladen wurden.
// Exportiert, damit sie nach einem Import (Schritt 3) erneut aufgerufen werden kann.
export async function refreshCardDataStatus() {
  const statusEl = document.getElementById('card-data-status');
  statusEl.classList.remove('error');
  statusEl.textContent = 'Wird geladen …';

  try {
    const counts = await countCardData();
    const importedAt = await getMeta('cardsImportedAt');

    const dateText = importedAt
      ? `Stand: ${new Date(importedAt).toLocaleString('de-DE')}`
      : 'Noch keine Kartendaten geladen.';

    statusEl.textContent =
      `${formatNumber(counts.cards)} Karten, ${formatNumber(counts.printings)} Drucke. ${dateText}`;

    // Beschriftung passend zum Zustand: erstes Laden oder Aktualisieren
    document.getElementById('import-button').textContent =
      counts.cards > 0 ? 'Kartendaten aktualisieren' : 'Kartendaten laden';
  } catch (error) {
    // Keine stillen Fehler: Meldung sichtbar anzeigen und in der Konsole protokollieren
    console.error('Kartendaten-Status konnte nicht gelesen werden:', error);
    statusEl.classList.add('error');
    statusEl.textContent = `Fehler beim Lesen der Datenbank: ${error.message}`;
  }
}

// Fragt nach dauerhaftem Speicher und zeigt das Ergebnis an.
async function showStorageStatus() {
  const statusEl = document.getElementById('storage-status');
  try {
    const persistent = await requestPersistentStorage();
    statusEl.textContent = persistent
      ? 'Dauerhaft: Der Browser löscht die Daten nicht bei Speichermangel.'
      : 'Nicht dauerhaft: Der Browser darf die Daten bei Speichermangel löschen. ' +
        'Installiere die App (kommt in Schritt 8) und mach regelmäßig ein Backup.';
  } catch (error) {
    console.error('Speicherstatus konnte nicht abgefragt werden:', error);
    statusEl.classList.add('error');
    statusEl.textContent = `Fehler: ${error.message}`;
  }
}

// Klick auf "Kartendaten laden": Import starten und Ergebnis anzeigen.
async function handleImportClick() {
  const button = document.getElementById('import-button');
  const messageEl = document.getElementById('import-message');

  // Ladezustand: Button sperren, damit ein Doppeltipp keine zweite Anfrage auslöst
  const originalLabel = button.textContent;
  button.disabled = true;
  button.textContent = 'Lade Kartendaten …';
  messageEl.className = '';
  messageEl.textContent = '';

  try {
    const result = await importCardData();

    let text = `Fertig: ${formatNumber(result.cardCount)} Karten und ` +
      `${formatNumber(result.printingCount)} Drucke gespeichert.`;
    if (result.skipped > 0) {
      text += ` ${formatNumber(result.skipped)} fehlerhafte Einträge wurden übersprungen.`;
    }
    messageEl.className = 'success';
    messageEl.textContent = text;

    // Signal an andere Ansichten (z. B. Suche): Kartendaten haben sich geändert
    window.dispatchEvent(new CustomEvent('carddata-changed'));
  } catch (error) {
    console.error('Import der Kartendaten fehlgeschlagen:', error);
    messageEl.className = 'error';
    messageEl.textContent = `${error.message} Deine bisherigen Kartendaten sind unverändert.`;
  } finally {
    // finally läuft immer, egal ob Erfolg oder Fehler
    button.disabled = false;
    button.textContent = originalLabel;
    refreshCardDataStatus(); // setzt auch die Button-Beschriftung neu
  }
}

// Wird einmal beim Start der App aufgerufen.
export function initSettingsView() {
  document.getElementById('import-button').addEventListener('click', handleImportClick);
  refreshCardDataStatus();
  showStorageStatus();
}
