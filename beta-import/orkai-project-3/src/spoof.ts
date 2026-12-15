/* Spoof-Tabelle und Versions-Vergleich.
 *  Die Tabelle mappt die "geloggte" Version auf die echte MCU-Version.
 *  z\.B. Display zeigt 1.6.7, MCU meldet intern 1.6.0.
 */

export interface VersionEntry {
  /** Was das Display / die App zeigt. */
  reported: string;
  /** Was die MCU intern meldet. */
  real: string;
  /** Semantischer Vergleichswert. */
  accept: number;          // Akzeptanzgrenze – alles ≤ accept gilt als "safe"
}

export const SPOOF_TABLE: VersionEntry[] = [
  { reported: '1.6.7', real: '1.6.0', accept: 160 },
  { reported: '1.6.3', real: '1.6.0', accept: 160 },
  { reported: '1.5.9', real: '1.5.0', accept: 150 },
  { reported: '1.5.5', real: '1.5.0', accept: 150 },
];

/** "1.6.7" → 167 */
export function semverToNum(v: string): number {
  const parts = v.split('.').map(Number);
  return (parts[0] ?? 0) * 100 + (parts[1] ?? 0) * 10 + (parts[2] ?? 0);
}

/** [1,6,0] → "1.6.0" */
export function bytesToVersion(bytes: number[]): string {
  return bytes.map(b => b.toString(16).toUpperCase()).join('.');
}

export function versionToBytes(v: string): number[] {
  return v.split('.').map(p => parseInt(p, 10));
}

export interface SpoofResult {
  /** true = neue FW darf geflasht werden. */
  allowed: boolean;
  reason: string;
  reported: string;
  real: string;
  reportedNum: number;
  realNum: number;
  acceptLimit: number;
}

/** Prüft ob ein Flash-Vorgang erlaubt ist. */
export function checkSpoof(reportedVer: string, incomingVer: string): SpoofResult {
  const reportedNum = semverToNum(reportedVer);
  const incomingNum = semverToNum(incomingVer);
  const entry = SPOOF_TABLE.find(e => e.reported === reportedVer);
  const accept = entry ? entry.accept : reportedNum;

  if (incomingNum <= accept) {
    return {
      allowed: true,
      reason: `${incomingVer} ≤ Akzeptanzgrenze ${accept} → Flash erlaubt.`,
      reported: reportedVer,
      real: entry?.real ?? '?',
      reportedNum,
      realNum: incomingNum,
      acceptLimit: accept
    };
  }
  return {
    allowed: false,
    reason: `${incomingVer} > Akzeptanzgrenze ${accept} → erst Downgrade nötig.`,
    reported: reportedVer,
    real: entry?.real ?? '?',
    reportedNum,
    realNum: incomingNum,
    acceptLimit: accept
  };
}