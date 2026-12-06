// accountView.js – Bereich "Online" in den Einstellungen:
// Server-Status, Anmelden/Abmelden, Anzeigename, Passwort, Abgleich und Hochladen
// der lokalen Sammlung. Kennt Supabase nicht: Anmeldung über auth.js, Daten über storage.js.

import {
  checkServerConnection, getMyProfile, updateDisplayName,
  getSyncStatus, syncNow, countPendingChanges,
  getLocalOnlySummary, prepareLocalUpload, uploadLocalCollection,
} from '../storage.js';
import { signIn, signOut, onAuthChange, changePassword, getActiveUser } from '../auth.js';
import { showMessage, lockButton } from './ui.js';

const el = (id) => document.getElementById(id);
const formatNumber = (n) => n.toLocaleString('de-DE');
const copiesText = (n) => `${formatNumber(n)} ${n === 1 ? 'Exemplar' : 'Exemplare'}`;
const changesText = (n) => `${formatNumber(n)} ${n === 1 ? 'Änderung' : 'Änderungen'}`;

// Zuletzt angezeigter Nutzer. undefined = noch unbekannt (direkt nach dem Start), null = abgemeldet.
let currentUser;
// Ob der Anzeigename schon vom Server geladen wurde (offline klappt das nicht)
let profileLoaded = false;

// ===== Server-Status =====

// Prüft die Verbindung zu Supabase und zeigt das Ergebnis an.
async function showServerStatus() {
  const statusEl = el('server-status');
  statusEl.classList.remove('error', 'success');
  statusEl.textContent = 'Server wird geprüft …';

  try {
    await checkServerConnection();
    statusEl.classList.add('success');
    statusEl.textContent = 'Server erreichbar ✓';
  } catch (error) {
    console.error('Server-Prüfung fehlgeschlagen:', error);
    statusEl.classList.add('error');
    statusEl.textContent = `Server nicht erreichbar: ${error.message}`;
  }
}

// ===== Anmeldestand anzeigen =====

function showAuthStatus(text, isError = false) {
  const statusEl = el('auth-status');
  statusEl.classList.toggle('error', isError);
  statusEl.textContent = text;
}

// Lädt den Anzeigenamen vom Server und zeigt ihn an.
async function loadProfile(user) {
  try {
    const profile = await getMyProfile();
    // Inzwischen abgemeldet oder ein anderer Nutzer? Dann ist das Ergebnis veraltet.
    if (currentUser?.id !== user.id) return;
    profileLoaded = true;
    el('display-name').value = profile.displayName;
    showAuthStatus(`Angemeldet als ${profile.displayName} (${user.email})`);
  } catch (error) {
    console.error('Profil konnte nicht geladen werden:', error);
    if (currentUser?.id !== user.id) return;
    showAuthStatus(`Angemeldet als ${user.email}. Profil nicht geladen: ${error.message}`, true);
  }
}

// Zeigt Anmeldeformular oder Kontobereich, je nachdem ob jemand angemeldet ist.
// Wird bei jeder Änderung der Anmeldung aufgerufen (siehe initAccountView).
function renderAccount(user) {
  // Gleicher Nutzer wie vorher (z. B. nur das Token wurde erneuert)? Dann nichts neu laden.
  const userChanged = currentUser === undefined || user?.id !== currentUser?.id;
  currentUser = user;

  el('login-form').hidden = Boolean(user);
  el('account').hidden = !user;
  renderSyncStatus(getSyncStatus());

  if (!user) {
    profileLoaded = false;
    showAuthStatus('Nicht angemeldet.');
    return;
  }

  // Für den Passwort-Manager: zu welchem Konto das Passwort-Formular gehört
  el('password-username').value = user.email;

  if (userChanged) {
    profileLoaded = false;
    el('display-name').value = '';
    refreshLocalUpload();
    if (navigator.onLine) {
      showAuthStatus(`Angemeldet als ${user.email}`);
      loadProfile(user);
    } else {
      // Offline kein Profil laden; das passiert, sobald das Netz zurück ist (handleConnectionChange)
      showAuthStatus(`Angemeldet als ${user.email} (offline)`);
    }
  }
}

// ===== Abgleich =====

// Uhrzeit, bei einem anderen Tag mit Datum
function formatSyncTime(iso) {
  const date = new Date(iso);
  const time = date.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === new Date().toDateString()
    ? time
    : `${date.toLocaleDateString('de-DE')} ${time}`;
}

// Zeigt den Stand des Abgleichs. status kommt aus storage.js (Ereignis "sync-status").
function renderSyncStatus(status) {
  const statusEl = el('sync-status');
  statusEl.classList.remove('error', 'success');
  if (!currentUser) {
    statusEl.textContent = '';
    return;
  }

  const last = status.lastSyncAt ? `Letzter Abgleich: ${formatSyncTime(status.lastSyncAt)}.` : '';
  const open = status.pending > 0 ? ` ${changesText(status.pending)} noch nicht hochgeladen.` : '';

  switch (status.state) {
    case 'syncing':
      statusEl.textContent = 'Wird abgeglichen …';
      break;
    case 'ok':
      statusEl.classList.add('success');
      statusEl.textContent = `Abgeglichen um ${formatSyncTime(status.lastSyncAt)} ✓${open}`;
      break;
    case 'offline':
      statusEl.textContent = status.pending > 0
        ? `Offline: ${changesText(status.pending)} ${status.pending === 1 ? 'wartet' : 'warten'} auf Internet. ${last}`
        : `Offline. ${last}`;
      break;
    case 'error':
      statusEl.classList.add('error');
      statusEl.textContent = `Abgleich fehlgeschlagen: ${status.message}${open}`;
      break;
    default:
      statusEl.textContent = 'Abgleich wird vorbereitet …';
  }
}

async function handleSyncClick() {
  const unlock = lockButton(el('sync-button'), 'Gleiche ab …');
  try {
    await syncNow();
  } catch {
    // Fehler zeigt schon die Statusanzeige (renderSyncStatus)
  } finally {
    unlock();
  }
}

// ===== Lokale Sammlung hochladen =====

// Zeigt den Hinweis "Lokale Sammlung hochladen", wenn es Karten ohne Konto gibt.
async function refreshLocalUpload() {
  const box = el('local-upload');
  if (!currentUser) {
    box.hidden = true;
    return;
  }
  try {
    const local = await getLocalOnlySummary();
    box.hidden = local.copies === 0 && local.decks === 0;
    const parts = [];
    if (local.copies > 0) parts.push(copiesText(local.copies));
    if (local.decks > 0) parts.push(`${formatNumber(local.decks)} ${local.decks === 1 ? 'Deck' : 'Decks'}`);
    el('local-upload-text').textContent =
      `Auf diesem Gerät liegen ${parts.join(' und ')} aus der Zeit ohne Anmeldung. ` +
      'Sie sind noch nicht in deinem Online-Konto.';
  } catch (error) {
    console.error('Lokale Sammlung konnte nicht gelesen werden:', error);
    box.hidden = false;
    el('local-upload-text').textContent = `Fehler beim Lesen der lokalen Sammlung: ${error.message}`;
  }
}

async function handleLocalUploadClick() {
  const messageEl = el('account-message');
  const unlock = lockButton(el('local-upload-button'), 'Bereite vor …');
  showMessage(messageEl, '');

  try {
    // Erst den aktuellen Online-Stand holen, damit die Rückfrage stimmt
    const preview = await prepareLocalUpload();
    if (preview.onlineCopies > 0) {
      const ok = window.confirm(
        `Deine Online-Sammlung hat schon ${copiesText(preview.onlineCopies)}.\n\n` +
        `Die ${copiesText(preview.localCopies)} von diesem Gerät werden dazugenommen. ` +
        'Gibt es einen Druck in beiden, gilt die höhere Anzahl.\n\nZusammenführen?');
      if (!ok) {
        showMessage(messageEl, 'Abgebrochen. Nichts wurde geändert.');
        return;
      }
    }

    const result = await uploadLocalCollection();
    showMessage(messageEl,
      result.uploaded
        ? 'Lokale Sammlung übernommen und hochgeladen.'
        : `Lokale Sammlung übernommen. Hochladen noch nicht möglich: ${result.message}`,
      result.uploaded ? 'success' : 'error');
  } catch (error) {
    console.error('Lokale Sammlung konnte nicht übernommen werden:', error);
    showMessage(messageEl, `${error.message} Deine Sammlung ist unverändert.`, 'error');
  } finally {
    unlock();
    refreshLocalUpload();
  }
}

// ===== Aktionen =====

async function handleLogin(event) {
  // Formular nicht "abschicken" (das würde die Seite neu laden), sondern selbst verarbeiten
  event.preventDefault();
  const messageEl = el('account-message');
  const unlock = lockButton(el('login-button'), 'Anmelden …');
  showMessage(messageEl, '');

  try {
    await signIn(el('login-email').value, el('login-password').value);
    el('login-password').value = '';
    showMessage(messageEl, 'Angemeldet.', 'success');
    // Die Anzeige aktualisiert sich über onAuthChange von selbst
  } catch (error) {
    console.error('Anmeldung fehlgeschlagen:', error);
    showMessage(messageEl, error.message, 'error');
  } finally {
    unlock();
  }
}

async function handleLogout() {
  const messageEl = el('account-message');
  const unlock = lockButton(el('logout-button'), 'Abmelden …');
  showMessage(messageEl, '');

  try {
    // Vorher noch hochladen, was geht
    if (navigator.onLine) {
      await syncNow().catch(() => {});
    }
    const pending = await countPendingChanges();
    if (pending > 0 && !window.confirm(
      `${changesText(pending)} ${pending === 1 ? 'ist' : 'sind'} noch nicht hochgeladen.\n\n` +
      'Sie bleiben auf diesem Gerät gespeichert und werden hochgeladen, sobald du dich ' +
      'hier wieder anmeldest.\n\nTrotzdem abmelden?')) {
      showMessage(messageEl, 'Abmelden abgebrochen.');
      return;
    }

    await signOut();
    // Eingaben des alten Kontos nicht stehen lassen
    el('display-name').value = '';
    el('password-current').value = '';
    el('password-new').value = '';
    el('password-details').open = false;
    showMessage(messageEl, 'Abgemeldet. Du siehst jetzt die Sammlung ohne Anmeldung.', 'success');
  } catch (error) {
    console.error('Abmelden fehlgeschlagen:', error);
    showMessage(messageEl, error.message, 'error');
  } finally {
    unlock();
  }
}

async function handleNameSubmit(event) {
  event.preventDefault();
  const messageEl = el('account-message');
  const unlock = lockButton(el('name-button'), 'Speichere …');
  showMessage(messageEl, '');

  try {
    const savedName = await updateDisplayName(el('display-name').value);
    el('display-name').value = savedName;
    profileLoaded = true;
    showAuthStatus(`Angemeldet als ${savedName} (${currentUser.email})`);
    showMessage(messageEl, 'Name gespeichert.', 'success');
  } catch (error) {
    console.error('Name konnte nicht gespeichert werden:', error);
    showMessage(messageEl, error.message, 'error');
  } finally {
    unlock();
  }
}

async function handlePasswordSubmit(event) {
  event.preventDefault();
  const messageEl = el('account-message');
  const unlock = lockButton(el('password-button'), 'Ändere …');
  showMessage(messageEl, '');

  try {
    await changePassword(el('password-current').value, el('password-new').value);
    el('password-current').value = '';
    el('password-new').value = '';
    el('password-details').open = false;
    showMessage(messageEl, 'Passwort geändert.', 'success');
  } catch (error) {
    console.error('Passwort konnte nicht geändert werden:', error);
    showMessage(messageEl, error.message, 'error');
  } finally {
    unlock();
  }
}

// Verbindung verloren oder wieder da: Server neu prüfen, ggf. fehlendes Profil nachladen.
function handleConnectionChange() {
  showServerStatus();
  if (navigator.onLine && currentUser && !profileLoaded) {
    loadProfile(currentUser);
  }
}

// ===== Start =====

export function initAccountView() {
  el('login-form').addEventListener('submit', handleLogin);
  el('logout-button').addEventListener('click', handleLogout);
  el('name-form').addEventListener('submit', handleNameSubmit);
  el('password-form').addEventListener('submit', handlePasswordSubmit);
  el('sync-button').addEventListener('click', handleSyncClick);
  el('local-upload-button').addEventListener('click', handleLocalUploadClick);

  window.addEventListener('online', handleConnectionChange);
  window.addEventListener('offline', handleConnectionChange);
  window.addEventListener('sync-status', (event) => renderSyncStatus(event.detail));
  showServerStatus();

  // Sofort den gemerkten Nutzer zeigen. Die erste Meldung der Bibliothek kann offline
  // bis zu einer halben Minute dauern, weil sie so lange versucht, das Token zu erneuern.
  renderAccount(getActiveUser());

  try {
    // Meldet sich mit dem aktuellen Stand und danach bei jeder Änderung
    onAuthChange(renderAccount);
  } catch (error) {
    // z. B. wenn die Supabase-Bibliothek nicht geladen werden konnte
    console.error('Anmeldung nicht verfügbar:', error);
    showAuthStatus(`Anmeldung nicht verfügbar: ${error.message}`, true);
  }
}
