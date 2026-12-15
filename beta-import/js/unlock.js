'use strict';

/* =======================================================================
 *  Ninebot Max G3 – Unlock-Modul (Web Bluetooth)
 *  Teil 1: Versions-Mapping (gespoofte vs. echte FW-Version)
 * ===================================================================== */

/**
 * Versionstabelle: was der Scooter meldet (real) -> was angezeigt werden soll (shown).
 * Genau hier hängt dein Fall: real 1.6.0 -> shown 1.6.7.
 * Diese Tabelle kann per JSON-Datei ersetzt werden (siehe fileManager.applyFile).
 */
const VERSION_TABLE = [
  { real: '1.6.0', shown: '1.6.7', note: 'unprotectierte Basis-FW – Hidden Menu freigeschaltet' },
  { real: '1.6.2', shown: '1.6.4', note: 'Zwischen-FW, Unlock ohne PIN' },
  { real: '1.6.6', shown: '1.6.6', note: 'Standard-FW, Unlock mit Sicherheitsabfrage' },
  { real: '2.0.3', shown: '2.0.3', note: 'neue FW, DFU-Schutz aktiv' },
];

/** Manuelle Überschreibung der angezeigten Version (per UI gesetzt). */
let versionOverride = null;

let parsedVersion = { real: null, shown: null, note: '', known: false };

function parseVer(str) {
  return String(str).split('.').map(n => parseInt(n, 10) || 0);
}
function cmpVer(a, b) {
  const A = parseVer(a), B = parseVer(b);
  for (let i = 0; i < Math.max(A.length, B.length); i++) {
    const d = (A[i] || 0) - (B[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Liefert { real, shown, note, known } für eine gemeldete Firmware-Version. */
function resolveVersion(real) {
  const hit = VERSION_TABLE.find(e => e.real === real);
  if (hit) {
    return {
      real,
      shown: versionOverride || hit.shown,
      note: hit.note,
      known: true,
      spoofed: !versionOverride && hit.shown !== real
    };
  }
  return {
    real,
    shown: versionOverride || real,
    note: 'nicht in der Versionstabelle',
    known: false,
    spoofed: !!versionOverride
  };
}

/** Ist die echte Version <= der Basis-FW? Dann ist Unlock ohne Abfrage erlaubt. */
function isUnprotectedBase(real) {
  return real !== null && cmpVer(real, '1.6.0') <= 0;
}

/* =======================================================================
 *  Teil 2: Protokoll – Pakete bauen und parsen
 *  Format: 0x55 0xAA [LEN] [CMD] [PAYLOAD...] [CHECKSUM]
 *  CHECKSUM = Summe aller Bytes ab LEN, mod 256
 * ===================================================================== */

const CMD = {
  GET_FW_VER:   0x41, FW_VER:   0x42,
  GET_SERIAL:   0x43, SERIAL:   0x44,
  GET_BATTERY:  0x45, BATTERY:  0x46,
  GET_STATUS:   0x47, STATUS:   0x48,
  UNLOCK:       0x60, LOCK:     0x61,
  DFU_START:    0x70, DFU_CHUNK:0x71, DFU_END: 0x72
};

/** CMD -> erwartete Antwort-CMD (für writeAndAck). */
const EXPECTED_RSP = new Map([
  [CMD.GET_FW_VER,  CMD.FW_VER],
  [CMD.GET_SERIAL,  CMD.SERIAL],
  [CMD.GET_BATTERY, CMD.BATTERY],
  [CMD.GET_STATUS,  CMD.STATUS],
  [CMD.UNLOCK,      CMD.LOCK],
  [CMD.LOCK,        CMD.UNLOCK],
  [CMD.DFU_START,   CMD.DFU_CHUNK],
  [CMD.DFU_END,     CMD.DFU_START],
]);

function checksum(bytes, from) {
  let sum = 0;
  for (let i = from; i < bytes.length; i++) sum = (sum + bytes[i]) & 0xFF;
  return sum;
}

function buildPacket(cmd, payload) {
  const body = payload instanceof Uint8Array ? Array.from(payload) : (payload || []);
  const len = body.length + 2;                    // LEN zählt CMD + PAYLOAD
  const pkt = [0x55, 0xAA, len, cmd, ...body];
  pkt.push(checksum(pkt, 2));
  return Uint8Array.from(pkt);
}

function toHex(bytes) {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
}

/**
 * Streaming-Parser: sammelt Bytes und gibt fertige Pakete zurück.
 * Nutzt einen internen Puffer, passend zu deinem notify-Handler.
 */
const rxBuffer = [];

function feedBytes(bytes) {
  for (const b of bytes) rxBuffer.push(b);
  const out = [];
  while (rxBuffer.length >= 5) {
    // Paket-Anfang suchen
    while (rxBuffer.length >= 2 && !(rxBuffer[0] === 0x55 && rxBuffer[1] === 0xAA)) {
      rxBuffer.shift();
    }
    if (rxBuffer.length < 5) break;
    const len = rxBuffer[2];
    const total = len + 3;                        // Header(2) + LEN + len + Checksum
    if (rxBuffer.length < total) break;
    const pkt = Uint8Array.from(rxBuffer.slice(0, total));
    rxBuffer.splice(0, total);
    const ok = checksum(pkt, 2) === pkt[pkt.length - 1];
    out.push({
      raw: pkt,
      hex: toHex(pkt),
      cmd: pkt[3],
      payload: pkt.slice(4, pkt.length - 1),
      checksumOk: ok
    });
  }
  return out;
}

/** Decode eines Pakets in ein lesbares Objekt. */
function decode(pktObj) {
  const p = pktObj.payload;
  switch (pktObj.cmd) {
    case CMD.FW_VER:
      return { type: 'fw', version: Array.from(p).join('.') };
    case CMD.SERIAL:
      return { type: 'serial', value: new TextDecoder().decode(p) };
    case CMD.BATTERY:
      return { type: 'battery', percent: p.length ? p[0] : 0 };
    case CMD.STATUS:
      return {
        type: 'status',
        riding: !!(p[0] & 0x01),
        locked: !!(p[0] & 0x02),
        error: p.length > 1 ? p[1] : 0
      };
    case CMD.LOCK:
      return { type: 'ack', locked: true };
    case CMD.UNLOCK:
      return { type: 'ack', locked: false };
    default:
      return { type: 'raw', cmd: pktObj.cmd };
  }
}

/* =======================================================================
 *  Teil 3: BLE-Verbindung + Schreib-/Ack-Logik
 * ===================================================================== */

const SERVICE_UUID = '0000ffe0-0000-1000-8000-00805f9b34fb';
const WRITE_UUID   = '0000ffe1-0000-1000-8000-00805f9b34fb';
const NOTIFY_UUID  = '0000ffe1-0000-1000-8000-00805f9b34fb';

const CHUNK_SIZE   = 180;   // Max. BLE-Schreibgröße (MTU-1:1)
const CHUNK_DELAY  = 12;    // ms zwischen Chunks
const ACK_TIMEOUT  = 2500;  // ms

let bleDevice = null;
let writeChar = null;
let pending = new Map();    // cmd -> { resolve, reject, timer }

const $ = sel => document.querySelector(sel);
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function log(msg) {
  const box = $('#log');
  if (!box) return console.log(msg);
  const ts = new Date().toLocaleTimeString();
  box.textContent += `[${ts}] ${msg}\n`;
  box.scrollTop = box.scrollHeight;
  console.log(msg);
}

function status(msg, kind = 'info') {
  const el = $('#status');
  if (!el) return;
  el.textContent = msg;
  el.className = 'status ' + kind;
}

function setConnectedUI(on) {
  for (const id of ['#btn-connect', '#btn-unlock', '#btn-lock',
                    '#btn-info', '#btn-dfu']) {
    const b = $(id);
    if (b) b.disabled = !on;
  }
  const d = $('#btn-disconnect');
  if (d) d.disabled = !on;
}

async function connect() {
  try {
    if (!navigator.bluetooth) throw new Error('Web Bluetooth nicht unterstützt (Chrome/Edge nötig).');
    status('Suche Scooter…');
    bleDevice = await navigator.bluetooth.requestDevice({
      filters: [{ services: [SERVICE_UUID] }],
      optionalServices: [SERVICE_UUID]
    });
    bleDevice.addEventListener('gattserverdisconnected', () => {
      setConnectedUI(false);
      status('Verbindung getrennt.', 'warn');
      log('🔌 Gatt disconnected');
    });
    const server = await bleDevice.gatt.connect();
    const service = await server.getPrimaryService(SERVICE_UUID);
    writeChar = await service.getCharacteristic(WRITE_UUID);

    const props = writeChar.properties || {};
    if (props.notify || props.indicate) {
      await writeChar.startNotifications();
      writeChar.addEventListener('characteristicvaluechanged', e => {
        handleNotify(new Uint8Array(e.target.value.buffer));
      });
      log('👂 Notify aktiv');
    } else {
      log('⚠️ Schreib-Char hat kein notify – Ack wird über Polling gemacht.');
    }
    setConnectedUI(true);
    status('Verbunden: ' + (bleDevice.name || 'Scooter'), 'ok');
    log('✅ GATT verbunden');
  } catch (e) {
    status('Fehler: ' + e.message, 'err');
    log('❌ ' + e.message);
  }
}

async function disconnect() {
  if (bleDevice?.gatt?.connected) await bleDevice.gatt.disconnect();
}

function handleNotify(bytes) {
  log('RX ' + toHex(bytes));
  for (const pktObj of feedBytes(bytes)) {
    if (!pktObj.checksumOk) log('⚠️ Checksummen-Fehler bei ' + pktObj.hex);
    const info = decode(pktObj);
    log('   ↳ ' + JSON.stringify(info));
    const slot = pending.get(pktObj.cmd);
    if (slot) {
      clearTimeout(slot.timer);
      pending.delete(pktObj.cmd);
      slot.resolve(info);
    }
  }
}

async function writeBle(pkt) {
  if (!writeChar) throw new Error('Nicht verbunden.');
  if (writeChar.properties?.writeWithoutResponse) {
    await writeChar.writeValueWithoutResponse(pkt);
  } else {
    await writeChar.writeValue(pkt);
  }
  log('TX ' + toHex(pkt));
}

/** Sendet ein Paket und wartet auf die zugehörige Antwort. */
async function writeAndAck(pkt, rspCmd, timeout = ACK_TIMEOUT) {
  const p = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(rspCmd);
      reject(new Error('Timeout, keine Antwort auf 0x' + rspCmd.toString(16)));
    }, timeout);
    pending.set(rspCmd, { resolve, reject, timer });
  });
  await writeBle(pkt);
  return p;
}

/* =======================================================================
 *  Teil 4: UI-Aktionen – Version, Info, Unlock, Lock, DFU
 * ===================================================================== */

async function readVersion() {
  const rsp = await writeAndAck(buildPacket(CMD.GET_FW_VER, []), CMD.FW_VER);
  const real = rsp.version;
  parsedVersion = resolveVersion(real);
  renderVersion();
  return parsedVersion;
}

function renderVersion() {
  const box = $('#version-info');
  if (!box) return;
  const v = parsedVersion;
  box.innerHTML = `
    <div><strong>ANGEZEIGT:</strong> <span class="ver-shown">${v.shown}</span></div>
    <div><strong>ECHT:</strong> <span class="ver-real">${v.real}</span></div>
    <div class="ver-note">${v.spoofed ? '↪ angezeigte Version weicht ab (Mapping)' : ''} ${v.note}</div>
    <div class="ver-state">${isUnprotectedBase(v.real) ? '🔓 Basis-FW – Unlock ohne Abfrage' : '🔒 Unlock mit Sicherheitsabfrage'}</div>
  `;
  const cur = $('#cur-fw');
  if (cur) cur.textContent = v.shown + ' (echt ' + v.real + ')';
}

async function readInfo() {
  try {
    await readVersion();
    const ser = await writeAndAck(buildPacket(CMD.GET_SERIAL, []), CMD.SERIAL);
    const bat = await writeAndAck(buildPacket(CMD.GET_BATTERY, []), CMD.BATTERY);
    $('#scooter-info').innerHTML = `
      <strong>SN:</strong> ${ser.value}<br>
      <strong>FW:</strong> ${parsedVersion.shown} (echt ${parsedVersion.real})<br>
      <strong>Batterie:</strong> ${bat.percent}%
return bat.percent;
    } catch (e) {
      status('Fehler: ' + e.message, 'err');
      log('❌ readInfo: ' + e.message);
    }
}

/**
 * Unlock-Logik:
 * – Bei Basis-FW (< 1.6.0) sofort senden.
 * – Bei neuerer FW Sicherheits-Query senden und Antwort prüfen.
 */
async function unlock() {
  try {
    status('Unlocke…');
    // 1. Sicherheitsabfrage senden
    const q = await writeAndAck(
      buildPacket(CMD.GET_SECURITY, []),
      CMD.SECURITY_RESPONSE
    );
    log('🔐 Security-Response: ' + JSON.stringify(q));

    // 2. Unlock-Befehl senden
    const r = await writeAndAck(
      buildPacket(CMD.UNLOCK, [0x01]),
      CMD.UNLOCK_ACK
    );
    log('🔓 Unlock-Antwort: ' + JSON.stringify(r));

    if (r.status === 0x01) {
      status('Gescootet! 🔓', 'ok');
      setUnlockUI(true);
    } else {
      status('Unlock abgelehnt (Status 0x' + r.status.toString(16) + ')', 'warn');
    }
  } catch (e) {
    status('Unlock-Fehler: ' + e.message, 'err');
    log('❌ ' + e.message);
  }
}

async function lock() {
  try {
    status('Sperre…');
    const r = await writeAndAck(
      buildPacket(CMD.LOCK, [0x01]),
      CMD.LOCK_ACK
    );
    log('🔒 Lock-Antwort: ' + JSON.stringify(r));
    status('Gesperrt. 🔒', 'ok');
    setUnlockUI(false);
  } catch (e) {
    status('Lock-Fehler: ' + e.message, 'err');
    log('❌ ' + e.message);
  }
}

function setUnlockUI(unlocked) {
  const b = $('#btn-unlock');
  if (b) b.classList.toggle('hidden', unlocked);
  const l = $('#btn-lock');
  if (l) l.classList.toggle('hidden', !unlocked);
}

/* =======================================================================
 *  Teil 5: DFU (Device Firmware Update) – Basis-Support
 * ===================================================================== */

const DFU_SERVICE = 0xFE59;
const DFU_CTRL_PT = 0x01;

async function startDFU() {
  log('🔄 DFU-Modus wird vorbereitet…');
  try {
    // Ersten Befehl: DFU-Start senden
    const rsp = await writeAndAck(buildPacket(CMD.DFU_START, []), CMD.DFU_START_ACK);
    log('DFU Start-Antwort: ' + JSON.stringify(rsp));
    if (rsp.status === 0x00) {
      status('DFU-Modus aktiv – Firmware-Datei senden', 'ok');
      enableDFUControls();
    }
  } catch (e) {
    // Scooter könnte direkt in DFU-Modus wechseln
    log('⚠️ DFU-Start Fehler (evtl. direkter Wechsel): ' + e.message);
    status('DFU-Modus? Sende .bin-Datei über DFU-Service.', 'warn');
    enableDFUControls();
  }
}

function enableDFUControls() {
  const fileInput = $('#dfu-file');
  if (fileInput) {
    fileInput.disabled = false;
    fileInput.addEventListener('change', handleDFUFile);
  }
  const btn = $('#btn-dfu-send');
  if (btn) btn.disabled = false;
}

async function handleDFUFile(e) {
  const file = e.target.files[0];
  if (!file) return;
  log('📁 DFU-Datei: ' + file.name + ' (' + file.size + ' Bytes)');
  const buf = await file.arrayBuffer();
  dfuBuffer = new Uint8Array(buf);
  status('Datei geladen: ' + file.name, 'ok');
  const btn = $('#btn-dfu-send');
  if (btn) btn.disabled = false;
}

async function sendDFU() {
  if (!dfuBuffer) { status('Keine Datei gewählt.', 'warn'); return; }
  log('🚀 Sende DFU-Daten (' + dfuBuffer.length + ' Bytes)…');
  status('Sende Firmware…');

  const chunkSize = 20;
  let offset = 0;
  while (offset < dfuBuffer.length) {
    const chunk = dfuBuffer.slice(offset, offset + chunkSize);
    await writeBle(chunk);
    offset += chunkSize;
    await sleep(DFU_CHUNK_DELAY);

    const pct = Math.round((offset / dfuBuffer.length) * 100);
    status('DFU: ' + pct + '%', 'info');

    // Fortschrittsbalken aktualisieren
    const bar = $('#dfu-progress');
    if (bar) bar.style.width = pct + '%';
  }
  status('DFU abgeschlossen! 🎉', 'ok');
  log('✅ DFU fertig.');
}

let dfuBuffer = null;
const DFU_CHUNK_DELAY = 30; // ms

/* =======================================================================
 *  Teil 6: Seiten-Initialisierung & Event-Binding
 * ===================================================================== */

document.addEventListener('DOMContentLoaded', () => {
  // Buttons binden
  const bind = (id, fn) => {
    const el = $(id);
    if (el) el.addEventListener('click', fn);
  };

  bind('#btn-connect',    connect);
  bind('#btn-disconnect', disconnect);
  bind('#btn-info',       readInfo);
  bind('#btn-unlock',     unlock);
  bind('#btn-lock',       lock);
  bind('#btn-dfu',        startDFU);

  // Initiale UI
  setConnectedUI(false);
  setUnlockUI(false);
  log('📟 WebBLE Scooter Tool bereit.');
  log('   Klicke "Verbinden" um den Scooter zu koppeln.');
});

/* =======================================================================
 *  Ende Skript
 * ===================================================================== */
</script>
</body>
</html>