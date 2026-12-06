// compare.js – reine Funktionen zum Vergleichen zweier Sammlungen.
// Kein Zugriff auf Anzeige oder Speicher.

import { countOwned } from './stats.js';

// Welche Karten werden in der Freunde-Ansicht gezeigt?
//   'all'       alle Karten, die der Freund besitzt
//   'missing'   Karten, die der Freund hat und mir ganz fehlen (kein einziger Druck)
//   'both'      Karten, die wir beide haben
//   'mine-only' Karten, die nur ich habe (z. B. als Tauschangebot)
// Verglichen wird pro Karte über alle Drucke, nicht pro Druck.
export const COMPARE_MODES = ['all', 'missing', 'both', 'mine-only'];

//   entries          = aufbereitete Karten aus buildSearchEntries()
//   myQuantities     = Map printing_id → Anzahl (meine Sammlung)
//   friendQuantities = Map printing_id → Anzahl (Sammlung des Freundes)
export function compareEntries(entries, myQuantities, friendQuantities, mode) {
  return entries.filter((entry) => {
    const mine = countOwned(entry.printings, myQuantities);
    const theirs = countOwned(entry.printings, friendQuantities);
    switch (mode) {
      case 'missing': return theirs > 0 && mine === 0;
      case 'both': return theirs > 0 && mine > 0;
      case 'mine-only': return mine > 0 && theirs === 0;
      default: return theirs > 0;
    }
  });
}
