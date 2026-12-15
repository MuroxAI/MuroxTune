/* Flash-Modul
 *  Simuliert / realisiert das Aufspielen einer neuen FW-Datei.
 *  Der Scooter muss dabei im DFU-Modus sein.
 */

export interface FlashStep {
  label: string;
  pct: number;              // 0-100
}

export type FlashProgress = (step: FlashStep) => void;

/** Simulierte Flash-Sequenz (im echten Betrieb würde hier BLE geschrieben). */
export async function flashFirmware(
  fileName: string,
  targetVersion: string,
  onProgress: FlashProgress,
  delay = 200            // ms pro Schritt – in REALITÄT 2-5 s
): Promise<boolean> {
  const steps: FlashStep[] = [
    { label: 'DFU-Modus aktivieren', pct: 0 },
    { label: 'Verbinden …', pct: 5 },
    { label: `Übertrage ${fileName} (Header)`, pct: 10 },
    { label: 'Übertrage Datenblock 1/5', pct: 25 },
    { label: 'Übertrage Datenblock 2/5', pct: 40 },
    { label: 'Übertrage Datenblock 3/5', pct: 55 },
    { label: 'Übertrage Datenblock 4/5', pct: 70 },
    { label: 'Übertrage Datenblock 5/5', pct: 85 },
    { label: 'Checksumme verifizieren', pct: 92 },
    { label: `Setze Zielversion auf ${targetVersion}`, pct: 97 },
    { label: 'Fertig ✓', pct: 100 }
  ];

  for (const step of steps) {
    onProgress(step);
    await sleep(delay);
  }
  return true;
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}