// sort.js – reine Sortierfunktionen. Kein Zugriff auf Anzeige oder Speicher.

// Vergleicht zwei Texte nach deutscher Sortierung (Groß-/Kleinschreibung egal).
// Für array.sort(): negativ = a zuerst, positiv = b zuerst.
export function compareText(a, b) {
  return a.localeCompare(b, 'de', { sensitivity: 'base' });
}

// Sortiert Objekte nach ihrem Namen. Liefert eine neue Liste, die alte bleibt unverändert.
export function sortByName(items, getName = (item) => item.name) {
  return [...items].sort((a, b) => compareText(getName(a), getName(b)));
}

// Reihenfolge der Seltenheiten im Spiel (von häufig nach selten).
// Das ist nur die SORTIERUNG: Welche Seltenheiten es gibt, kommt aus den Daten.
// Unbekannte neue Werte landen alphabetisch am Ende.
const RARITY_ORDER = ['Ordinary', 'Exceptional', 'Elite', 'Unique'];

export function sortRarities(rarities) {
  const rank = (r) => {
    const index = RARITY_ORDER.indexOf(r);
    return index === -1 ? RARITY_ORDER.length : index;
  };
  return [...rarities].sort((a, b) => rank(a) - rank(b) || compareText(a, b));
}
