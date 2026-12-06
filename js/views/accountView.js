// accountView.js – Bereich "Online" in den Einstellungen:
// Server-Status, Anmelden/Abmelden, Anzeigename und Passwort.
// Kennt Supabase nicht: Anmeldung läuft über auth.js, Daten über storage.js.

import { checkServerConnection, getMyProfile, updateDisplayName } from '../storage.js';
import { signIn, signOut, onAuthChange, changePassword } from '../auth.js';
import { showMessage, lockButton } from './ui.js';

const el = (id) => document.getElementById(id);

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
    showAuthStatus(`Angemeldet als ${user.email}`);
    loadProfile(user);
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
    await signOut();
    // Eingaben des alten Kontos nicht stehen lassen
    el('display-name').value = '';
    el('password-current').value = '';
    el('password-new').value = '';
    el('password-details').open = false;
    showMessage(messageEl, 'Abgemeldet.', 'success');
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

  window.addEventListener('online', handleConnectionChange);
  window.addEventListener('offline', handleConnectionChange);
  showServerStatus();

  try {
    // Meldet sich sofort mit dem aktuellen Stand und danach bei jeder Änderung
    onAuthChange(renderAccount);
  } catch (error) {
    // z. B. wenn die Supabase-Bibliothek nicht geladen werden konnte
    console.error('Anmeldung nicht verfügbar:', error);
    showAuthStatus(`Anmeldung nicht verfügbar: ${error.message}`, true);
  }
}
