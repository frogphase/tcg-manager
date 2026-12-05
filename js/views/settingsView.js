// settingsView.js – Darstellung der Ansicht "Einstellungen".
// Holt Daten nur über storage.js, weiß also nicht, wo sie liegen.

import { countCardData, getMeta, requestPersistentStorage } from '../storage.js';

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

    statusEl.textContent = `${counts.cards} Karten, ${counts.printings} Drucke. ${dateText}`;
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

// Wird einmal beim Start der App aufgerufen.
export function initSettingsView() {
  refreshCardDataStatus();
  showStorageStatus();
}
