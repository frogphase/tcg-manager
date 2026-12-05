// sort.js – reine Sortierfunktionen. Kein Zugriff auf Anzeige oder Speicher.

// Vergleicht zwei Texte nach deutscher Sortierung (Groß-/Kleinschreibung egal).
// Für array.sort(): negativ = a zuerst, positiv = b zuerst.
export function compareText(a, b) {
  return (a ?? '').localeCompare(b ?? '', 'de', { sensitivity: 'base' });
}

// Sortiert Objekte nach ihrem Namen. Liefert eine neue Liste, die alte bleibt unverändert.
export function sortByName(items, getName = (item) => item.name) {
  return [...items].sort((a, b) => compareText(getName(a), getName(b)));
}

// Erzeugt eine Rang-Funktion aus einer festen Reihenfolge.
// Unbekannte Werte bekommen den letzten Rang (landen also hinten).
function rankIn(order) {
  return (value) => {
    const index = order.indexOf(value);
    return index === -1 ? order.length : index;
  };
}

// Reihenfolge der Seltenheiten im Spiel (von häufig nach selten).
// Das ist nur die SORTIERUNG: Welche Seltenheiten es gibt, kommt aus den Daten.
const rarityRank = rankIn(['Ordinary', 'Exceptional', 'Elite', 'Unique']);

export function sortRarities(rarities) {
  return [...rarities].sort((a, b) => rarityRank(a) - rarityRank(b) || compareText(a, b));
}

// Reihenfolge der Finishes. Auch hier nur die Sortierung, unbekannte Werte hinten.
const finishRank = rankIn(['Standard', 'Foil', 'Rainbow']);

// Sortiert die Drucke einer Karte: nach Set (Set-Code = zeitlich), dann Finish,
// dann Produkt, dann Slug (unterscheidet Varianten wie foot_soldier_1/_2/_3).
export function sortPrintings(printings) {
  return [...printings].sort((a, b) =>
    compareText(a.set_code, b.set_code) ||
    finishRank(a.finish) - finishRank(b.finish) ||
    compareText(a.product, b.product) ||
    compareText(a.slug, b.slug)
  );
}
