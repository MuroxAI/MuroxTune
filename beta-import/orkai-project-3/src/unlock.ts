/* Hauptlogik: Unlock-Ablauf
 *
 *  1. Scooter auslesen → MCU-FV fragen.
 *  2. Spoof-Tabelle prüfen → geloggte vs. reale Version.
 *  3. Wenn neue FW vorliegt und > Akzeptanzgrenze → erst Downgrade.
 *  4. MCU zwingen, alte Versionsnummer zu melden (Spoof schreiben).
 *  5. Neue FW flashen.
 */

import { CMD, buildPacket } from './protocol';
import { SPOOF_TABLE, checkSpoof, semverToNum, bytesToVersion, versionToBytes } from './spoof';
import { flashFirmware, FlashStep } from './flash';

export interface UnlockState {
  phase: 'idle' | 'reading' | 'deciding' | 'downgrading' | 'spoofing' | 'flashing' | 'done' | 'error';
  message: string;
  detail: string;
}

export type StateListener = (s: UnlockState) => void;

export interface FirmwareFile {
  name: string;
  version: string;
  size: number;             // Bytes (nur für Fortschrittsbalken)
}

export class UnlockController {
  private state: UnlockState = { phase: 'idle', message: 'Bereit', detail: '' };
  private listeners: StateListener[] = [];

  constructor(
    /** Aktuelle FW die der Scooter meldet. */
    private currentVersion: string = '1.5.0',
    /** FW die neu drauf soll. */
    private targetFile: FirmwareFile | null = null
  ) {}

  onChange(fn: StateListener): void { this.listeners.push(fn); }
  private emit(s: UnlockState): void {
    this.state = s;
    this.listeners.forEach(fn => fn(s));
  }

  getState(): UnlockState { return this.state; }

  /** Setze das Ziel-FW-File. */
  setTarget(file: FirmwareFile): void {
    this.targetFile = file;
    this.emit({ phase: 'idle', message: `Ziel gesetzt: ${file.name} (${file.version})`, detail: '' });
  }

  /** Gesamter Unlock-Ablauf. */
  async run(): Promise<void> {
    if (!this.targetFile) {
      this.emit({ phase: 'error', message: 'Kein FW-File gewählt.', detail: 'Bitte erst eine Datei laden.' });
      return;
    }

    // Phase 1: Scooter auslesen
    this.emit({ phase: 'reading', message: 'Scooter wird ausgelesen …', detail: `MCU-Frage: ${CMD.FW_GET}` });
    await this.simDelay(600);
    const realVer = this.currentVersion;           // In REALITÄT: BLE-Paket lesen
    const realNum = semverToNum(realVer);
    this.emit({ phase: 'reading', message: `MCU meldet: ${realVer}`, detail: `SemVer-Num: ${realNum}` });

    // Phase 2: Entscheiden
    this.emit({ phase: 'deciding', message: 'Entscheide Strategie …', detail: `Ziel: ${this.targetFile.version}` });
    const spoofEntry = SPOOF_TABLE.find(e => e.real === realVer);
    const acceptLimit = spoofEntry ? spoofEntry.accept : realNum;
    const targetNum = semverToNum(this.targetFile.version);

    if (targetNum <= acceptLimit) {
      // Neue FW ist innerhalb der Akzeptanzgrenze → direkt flashen.
      this.emit({ phase: 'deciding', message: `${this.targetFile.version} ≤ Grenze ${acceptLimit} → direkt flashen`, detail: 'Kein Downgrade nötig.' });
    } else {
      // Downgrade nötig
      this.emit({ phase: 'downgrading', message: 'Downgrade erforderlich!', detail: `Gehe von ${realVer} zurück auf Akzeptanzgrenze.` });
      await this.simDelay(400);
      // Downgrade-FW "flashen"
      const downgradeOk = await flashFirmware(
        'downgrade.bin',
        spoofEntry?.real ?? '1.5.0',
        step => this.emit({ phase: 'downgrading', message: step.label, detail: `${step.pct}%` }),
        150
      );
      if (!downgradeOk) {
        this.emit({ phase: 'error', message: 'Downgrade fehlgeschlagen.', detail: '' });
        return;
      }
    }

    // Phase 3: Spoof schreiben
    this.emit({ phase: 'spoofing', message: 'Schreibe Spoof-Tabelle in MCU …', detail: `MCU soll jetzt ${this.targetFile.version} melden.` });
    await this.simDelay(300);
    const spoofPkt = buildPacket(CMD.SPOOF_SET, versionToBytes(this.targetFile.version));
    this.emit({ phase: 'spoofing', message: 'Spoof-Paket gesendet.', detail: `Paket: ${Array.from(spoofPkt).map(b => b.toString(16).padStart(2,'0')).join(' ')}` });
    await this.simDelay(200);

    // Phase 4: Neue FW flashen
    this.emit({ phase: 'flashing', message: `Flash: ${this.targetFile.name}`, detail: '0%' });
    const flashOk = await flashFirmware(
      this.targetFile.name,
      this.targetFile.version,
      step => this.emit({ phase: 'flashing', message: step.label, detail: `${step.pct}%` }),
      200
    );
    if (!flashOk) {
      this.emit({ phase: 'error', message: 'Flash fehlgeschlagen.', detail: '' });
      return;
    }

    this.currentVersion = this.targetFile.version;
    this.emit({ phase: 'done', message: `Unlock abgeschlossen ✓  Jetzt: ${this.currentVersion}`, detail: 'Scooter kann neu starten.' });
  }

  private simDelay(ms: number): Promise<void> {
    return new Promise(r => setTimeout(r, ms));
  }
}