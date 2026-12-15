// cardTags.js – eigene Schlagworte (Tags) pro Karte in der Oberfläche:
// - ein Zwischenspeicher aller Schlagworte des aktuellen Nutzers (für Suche und Anzeige),
// - der Baustein zum Bearbeiten in der aufgeklappten Karte.
// Gespeichert wird nur über storage.js, die Regeln stehen in logic/tags.js.
//
// Signale:
//   'card-tags-changed' (von außen: Abgleich, Anmeldung, Backup) → Zwischenspeicher neu laden
//   'card-tags-updated' (von hier) → Zwischenspeicher ist neu; detail.source = 'editor',
//                                    wenn die Änderung aus dem Bearbeiten-Baustein kam

import { getCardTags, setCardTags } from '../storage.js';
import {
  tagsByCard, tagSuggestions, normalizeTag, MAX_TAG_LENGTH, isFavorite, visibleTags, withFavorite,
} from '../logic/tags.js';
import { make } from './cardList.js';

let tagMap = new Map();   // card_id → ["removal", …]
let loading = null;       // laufendes Laden (damit mehrere Ansichten nur einmal laden)

// Lädt alle Schlagworte (nur einmal, außer force = true) und meldet 'card-tags-updated'.
export function loadCardTags(force = false) {
  if (loading && !force) return loading;
  loading = getCardTags()
    .then((rows) => {
      tagMap = tagsByCard(rows);
      updateSuggestionList();
      announce('load');
    })
    .catch((error) => {
      // Keine stillen Fehler: in der Konsole melden; Suche und Anzeige laufen ohne Schlagworte weiter
      console.error('Schlagworte konnten nicht geladen werden:', error);
      loading = null;
    });
  return loading;
}

// Schlagworte einer Karte (leere Liste, wenn keine)
export const getTagsOf = (cardId) => tagMap.get(cardId) ?? [];

// Alle Schlagworte als Map card_id → Liste (für die Suche in logic/filter.js)
export const getTagMap = () => tagMap;

function announce(source) {
  window.dispatchEvent(new CustomEvent('card-tags-updated', { detail: { source } }));
}

// Änderungen von außen (Abgleich, Anmeldung, Backup-Import): neu laden
window.addEventListener('card-tags-changed', () => loadCardTags(true));

// ===== Vorschläge beim Eingeben =====
// Eine gemeinsame <datalist> für alle Eingabefelder: Der Browser zeigt beim Tippen
// passende, schon benutzte Schlagworte an.
const SUGGESTION_LIST_ID = 'tag-suggestions';

function updateSuggestionList() {
  let list = document.getElementById(SUGGESTION_LIST_ID);
  if (!list) {
    list = document.createElement('datalist');
    list.id = SUGGESTION_LIST_ID;
    document.body.append(list);
  }
  list.replaceChildren(...tagSuggestions(tagMap).map((tag) => {
    const option = document.createElement('option');
    option.value = tag;
    return option;
  }));
}

// ===== Anzeige im Kartenkopf =====

// Text für die Zeile im Kartenkopf: "#removal #early" (leer, wenn keine Schlagworte).
// Der Favoriten-Stern steht nicht hier, sondern neben dem Kartennamen.
export const tagLineText = (tags) => visibleTags(tags).map((tag) => `#${tag}`).join(' ');

// ===== Bearbeiten in der aufgeklappten Karte =====

// Baut den Bereich "Favorit und Schlagworte" für eine Karte.
//   onSaved(tags) wird nach jedem erfolgreichen Speichern aufgerufen (z. B. Kartenkopf aktualisieren)
export function renderTagEditor(cardId, onSaved) {
  const box = make('div', 'tag-editor');

  // Stern-Knopf: Favorit an/aus. Gespeichert als besonderes Schlagwort (siehe logic/tags.js).
  // aria-pressed sagt Screenreadern, ob der Knopf "an" ist.
  const favoriteButton = make('button', 'favorite-toggle');
  favoriteButton.type = 'button';
  favoriteButton.addEventListener('click', () =>
    save(withFavorite(getTagsOf(cardId), !isFavorite(getTagsOf(cardId)))));

  const title = make('div', 'tag-title', 'Schlagworte');
  const list = make('ul', 'tag-list');
  const errorEl = make('p', 'error');
  errorEl.setAttribute('role', 'alert');

  // Formular: Die Enter-Taste der Tastatur fügt hinzu
  const form = make('form', 'tag-add');
  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = 'Schlagwort hinzufügen, z. B. removal';
  input.setAttribute('aria-label', 'Schlagwort hinzufügen');
  input.setAttribute('list', SUGGESTION_LIST_ID);
  input.setAttribute('enterkeyhint', 'done');
  input.autocomplete = 'off';
  input.maxLength = MAX_TAG_LENGTH;
  const addButton = make('button', 'qty-button', '+');
  addButton.type = 'submit';
  addButton.setAttribute('aria-label', 'Schlagwort hinzufügen');
  form.append(input, addButton);

  const save = async (tags) => {
    try {
      const saved = await setCardTags(cardId, tags);
      if (saved.length) tagMap.set(cardId, saved); else tagMap.delete(cardId);
      updateSuggestionList();
      showTags();
      errorEl.textContent = '';
      onSaved?.(saved);
      announce('editor');
      return true;
    } catch (error) {
      console.error('Schlagworte konnten nicht gespeichert werden:', error);
      errorEl.textContent = `Speichern fehlgeschlagen: ${error.message}`;
      return false;
    }
  };

  // Ein Kästchen pro Schlagwort, mit × zum Entfernen
  function showTags() {
    const favorite = isFavorite(getTagsOf(cardId));
    favoriteButton.textContent = favorite ? '★ Favorit' : '☆ Als Favorit markieren';
    favoriteButton.setAttribute('aria-pressed', String(favorite));
    const tags = visibleTags(getTagsOf(cardId));
    list.hidden = tags.length === 0;
    list.replaceChildren(...tags.map((tag) => {
      const chip = make('li', 'tag-chip');
      const remove = make('button', 'tag-remove', '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Schlagwort ${tag} entfernen`);
      remove.addEventListener('click', () => save(getTagsOf(cardId).filter((t) => t !== tag)));
      chip.append(make('span', '', tag), remove);
      return chip;
    }));
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();   // Formular nicht wirklich abschicken (kein Neuladen der Seite)
    const tag = normalizeTag(input.value);
    if (!tag) return;
    if (await save([...getTagsOf(cardId), tag])) {
      input.value = '';
      input.focus();          // gleich das nächste Schlagwort eingeben können
    }
  });

  showTags();
  box.append(favoriteButton, title, list, form, errorEl);
  return box;
}
