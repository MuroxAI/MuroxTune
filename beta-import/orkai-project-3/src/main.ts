/* Einstiegspunkt
 *  Wird im Browser geladen. Initialisiert Log, UI und startet den Controller.
 */

import { Log } from './log';
import { buildUI } from './ui';

const log = new Log();

document.addEventListener('DOMContentLoaded', () => {
  log.info('Ninebot Max G3 Unlock-Konsole geladen.');
  log.info('Warte auf FW-Datei …');

  buildUI(log);

  log.info('Bereit. Bitte FW-Datei wählen und "Unlock starten" klicken.');
});