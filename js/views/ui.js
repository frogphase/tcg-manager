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

// Füllt eine Auswahlliste neu: zuerst "alle" (Wert ''), dann options [{ value, label }].
// allLabel = null: kein "alle"-Eintrag, eine der options muss gewählt sein.
// Eine bisherige Auswahl bleibt erhalten, falls es sie noch gibt.
export function fillSelect(select, allLabel, options) {
  const previous = select.value;
  const option = (value, label) => {
    const element = document.createElement('option');
    element.value = value;
    element.textContent = label;   // textContent: Werte aus den Daten nie als HTML
    return element;
  };
  const allOption = allLabel === null ? [] : [option('', allLabel)];
  select.replaceChildren(...allOption, ...options.map(({ value, label }) => option(value, label)));
  const fallback = allLabel === null ? (options[0]?.value ?? '') : '';
  select.value = options.some((o) => o.value === previous) ? previous : fallback;
}
