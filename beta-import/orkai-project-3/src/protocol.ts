/* Ninebot-Paketprotokoll
 * 0x55 0xAA [LEN] [CMD] [PAYLOAD...] [CHECKSUM]
 * LEN      = Anzahl Bytes ab CMD (inkl. CMD)
 * CHECKSUM = Summe aller Bytes ab LEN, mod 256
 */

export const HEADER_0 = 0x55;
export const HEADER_1 = 0xAA;

/** Befehle. Die mit "?" sind aus dem Sniff-Log zu bestätigen. */
export const CMD = {
  INFO_REQ: 0x01, INFO_RSP: 0x02,      // Seriennummer, Modell, HW
  RIDE_INFO: 0x11,                      // Telemetrie: Speed, Akku, Lock-Status
  SET_LIGHTS: 0x21,                     // ? Licht an/aus
  SET_UNIT: 0x22,                       // ? km / miles
  LOCK: 0x31, LOCK_ACK: 0x32,
  UNLOCK: 0x33, UNLOCK_ACK: 0x34,
  FW_GET: 0x41, FW_RSP: 0x42,           // ? FW-Version aus dem MCU
  DFU_START: 0x51, DFU_DATA: 0x52, DFU_END: 0x53,
  SPOOF_SET: 0x61, SPOOF_ACK: 0x62      // ? Versions-Spoof schreiben
} as const;

export type CmdValue = (typeof CMD)[keyof typeof CMD];

/** CMD → erwartete Antwort-CMD (für request/ack). */
export const EXPECTED_RSP: Partial<Record<CmdValue, CmdValue>> = {
  [CMD.INFO_REQ]: CMD.INFO_RSP,
  [CMD.FW_GET]: CMD.FW_RSP,
  [CMD.LOCK]: CMD.LOCK_ACK,
  [CMD.UNLOCK]: CMD.UNLOCK_ACK,
  [CMD.SPOOF_SET]: CMD.SPOOF_ACK,
  [CMD.DFU_START]: CMD.DFU_END,
  [CMD.DFU_END]: CMD.DFU_START
};

export function checksum(bytes: Uint8Array, from = 2): number {
  let sum = 0;
  for (let i = from; i < bytes.length; i++) sum = (sum + bytes[i]) & 0xff;
  return sum;
}

export function buildPacket(cmd: number, payload: Uint8Array | number[] = []): Uint8Array {
  const body = payload instanceof Uint8Array ? Array.from(payload) : payload;
  const len = body.length + 1;                       // LEN = CMD + PAYLOAD
  const pkt = [HEADER_0, HEADER_1, len, cmd, ...body];
  pkt.push(checksum(Uint8Array.from(pkt)));
  return Uint8Array.from(pkt);
}

export function toHex(bytes: Uint8Array | number[]): string {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
}

export interface ParsedPacket {
  raw: Uint8Array;
  hex: string;
  cmd: number;
  payload: Uint8Array;
  checksumOk: boolean;
}

export interface DecodeResult {
  kind: 'info' | 'ride' | 'fw' | 'ack' | 'raw';
  text: string;
  data: Record<string, unknown>;
}

export function decode(pkt: ParsedPacket): DecodeResult {
  const p = Array.from(pkt.payload);
  switch (pkt.cmd) {
    case CMD.INFO_RSP:
      return { kind: 'info', text: `Info: ${toHex(pkt.payload)}`, data: { bytes: p } };
    case CMD.RIDE_INFO:
      return {
        kind: 'ride',
        text: `Speed ${p[0] ?? 0} km/h · Akku ${p[1] ?? 0}% · ${p[2] & 0x02 ? 'LOCK' : 'READY'}`,
        data: { speed: p[0], battery: p[1], flags: p[2] }
      };
    case CMD.FW_RSP:
      return {
        kind: 'fw',
        text: `FW (MCU): ${p.map(v => v.toString(16).padStart(2, '0').toUpperCase()).join('.')}`,
        data: { bytes: p }
      };
    case CMD.LOCK_ACK:
    case CMD.UNLOCK_ACK:
      return { kind: 'ack', text: 'ACK empfangen', data: { ack: true } };
    default:
      return { kind: 'raw', text: `CMD 0x${pkt.cmd.toString(16)} → ${toHex(pkt.payload)}`, data: {} };
  }
}

/** Streaming-Parser: sammelt Bytes aus notify und liefert komplette Pakete. */
export class PacketParser {
  private buf: number[] = [];
  constructor(private onPacket: (p: ParsedPacket) => void) {}

  push(bytes: Uint8Array): void {
    for (const b of bytes) this.buf.push(b);
    this.drain();
  }

  private drain(): void {
    while (this.buf.length >= 5) {
      while (this.buf.length >= 2 && !(this.buf[0] === HEADER_0 && this.buf[1] === HEADER_1)) {
        this.buf.shift();
      }
      if (this.buf.length < 5) return;
      const len = this.buf[2];
      const total = len + 2;                          // Header(2) + len + Checksum(1)
      if (this.buf.length < total) return;
      const raw = Uint8Array.from(this.buf.slice.slice(0, total);
      this.buf = this.buf.slice(total);
      const cmd = raw[3];
      const payload = raw.slice(4, raw.length - 1);
      const cksum = raw[raw.length - 1];
      const expected = checksum(raw);
      this.onPacket({ raw, hex: toHex(raw), cmd, payload, checksumOk: cksum === expected });
    }
  }
}