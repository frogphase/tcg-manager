// ui.js – kleine Darstellungs-Helfer, die mehrere Ansichten brauchen.

// Meldung unter einem Button anzeigen. type: '' | 'success' | 'error'
export function showMessage(element, text, type = '') {
  element.className = `message ${type}`.trim();
  element.textContent = text;
}

// Button während einer Aktion sperren und beschriften; liefert eine Funktion zum Zurücksetzen.
export function lockButton(button, busyLabel) {
  const originalLabel = button.textContent;
  button.disabled = true;
  button.textContent = busyLabel;
  return () => {
    button.disabled = false;
    button.textContent = originalLabel;
  };
}
