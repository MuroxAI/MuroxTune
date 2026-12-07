// ============================================================
// Private Access Gate (SHA-256 PIN Check)
// ============================================================
const DEFAULT_PIN = "2468";

const authGate = document.getElementById("auth-gate");
const appEl = document.getElementById("app");
const authForm = document.getElementById("auth-form");
const pinInput = document.getElementById("pin-input");
const authError = document.getElementById("auth-error");
const lockBtn = document.getElementById("lock-btn");

async function sha256(text) {
  const data = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function unlockApp() {
  sessionStorage.setItem("nb_unlocked", "1");
  authGate.classList.add("hidden");
  appEl.classList.remove("hidden");
}

function lockApp() {
  sessionStorage.removeItem("nb_unlocked");
  appEl.classList.add("hidden");
  authGate.classList.remove("hidden");
  pinInput.value = "";
}

if (sessionStorage.getItem("nb_unlocked") === "1") {
  unlockApp();
}

authForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const entered = pinInput.value.trim();
  const expectedHash = await sha256(DEFAULT_PIN);
  const enteredHash = await sha256(entered);
  if (enteredHash === expectedHash) {
    authError.classList.add("hidden");
    unlockApp();
  } else {
    authError.classList.remove("hidden");
  }
});

lockBtn.addEventListener("click", lockApp);

// ============================================================
// Web Bluetooth & Ninebot Protocol Constants
// ============================================================
const NUS_SERVICE = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const NUS_TX = "6e400002-b5a3-f393-e0a9-e50e24dcca9e"; // Write to scooter
const NUS_RX = "6e400003-b5a3-f393-e0a9-e50e24dcca9e"; // Notify from scooter
const MI_SERVICE = 0xfe95;

// DOM Elements
const connectBtn = document.getElementById("connect-btn");
const demoModelSelect = document.getElementById("demo-model-select");
const demoBtn = document.getElementById("demo-btn");
const disconnectBtn = document.getElementById("disconnect-btn");
const refreshBtn = document.getElementById("refresh-btn");
const scanAllCheckbox = document.getElementById("scan-all-checkbox");
const browserWarning = document.getElementById("browser-warning");
const statusPill = document.getElementById("status-pill");

const devNameEl = document.getElementById("dev-name");
const scooterIdEl = document.getElementById("scooter-id");
const drvVersionEl = document.getElementById("drv-version");
const bleVersionEl = document.getElementById("ble-version");
const bmsVersionEl = document.getElementById("bms-version");
const protoModeEl = document.getElementById("proto-mode");

const dropZone = document.getElementById("drop-zone");
const fwFileInput = document.getElementById("fw-file");
const selectFileBtn = document.getElementById("select-file-btn");
const demoFwBtn = document.getElementById("demo-fw-btn");
const fwMetaEl = document.getElementById("fw-meta");
const fwFilenameEl = document.getElementById("fw-filename");
const fwSizeEl = document.getElementById("fw-size");
const fwCompatEl = document.getElementById("fw-compat");
const dryRunCheckbox = document.getElementById("dry-run-checkbox");
const flashBtn = document.getElementById("flash-btn");
const flashProgressWrap = document.getElementById("flash-progress-wrap");
const flashProgressFill = document.getElementById("flash-progress-fill");
const flashProgressText = document.getElementById("flash-progress-text");

const bleLogEl = document.getElementById("ble-log");
const clearLogBtn = document.getElementById("clear-log-btn");

if (!navigator.bluetooth) {
  browserWarning.classList.remove("hidden");
  connectBtn.disabled = true;
}

// State
let bleDevice = null;
let bleServer = null;
let txChar = null;
let rxChar = null;
let loadedFirmware = null;
let detectedDrvVersion = null;
let rxBuffer = [];
let pendingResolve = null;
let demoMode = false;
let activeDemoModel = "g30";

const DEMO_MODELS = {
  g30: {
    bleName: "NBG30Max_Demo",
    label: "Ninebot Max G30",
    sn: "N4GSD2140K0123",
    drv: [0x63, 0x01],
    ble: [0x17, 0x01],
    bms: [0x58, 0x01],
    fwName: "CFW_Max_G30_DRV1.6.3_Demo.bin",
  },
  g3: {
    bleName: "NBMaxG3_Demo",
    label: "Ninebot Max G3",
    sn: "N5G3D2510A0842",
    drv: [0x82, 0x01],
    ble: [0x24, 0x01],
    bms: [0x71, 0x01],
    fwName: "CFW_Max_G3_DRV1.8.2_Demo.bin",
  },
};

function log(msg) {
  const time = new Date().toLocaleTimeString("de-DE");
  bleLogEl.textContent += `[${time}] ${msg}\n`;
  bleLogEl.scrollTop = bleLogEl.scrollHeight;
}

clearLogBtn.addEventListener("click", () => {
  bleLogEl.textContent = "";
});

function toHex(bytes) {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0").toUpperCase())
    .join(" ");
}

// ============================================================
// Ninebot Packet Builder & Parser (5A A5)
// ============================================================
function buildNinebotPacket(src, dst, cmd, arg, payload = []) {
  const len = payload.length;
  const body = [len, src, dst, cmd, arg, ...payload];
  let sum = 0;
  for (const b of body) sum += b;
  const crc = (~sum) & 0xffff;
  return new Uint8Array([0x5a, 0xa5, ...body, crc & 0xff, (crc >> 8) & 0xff]);
}

function parseVersionBytes(b0, b1) {
  // Ninebot stores version e.g. 0x01 0x63 -> 1.6.3 or BCD
  const major = b1 & 0x0f;
  const minor = (b0 >> 4) & 0x0f;
  const patch = b0 & 0x0f;
  return `${major}.${minor}.${patch}`;
}

function handleIncomingBytes(chunk) {
  for (const b of chunk) {
    rxBuffer.push(b);
  }
  // Look for 5A A5 or 55 AA frame
  while (rxBuffer.length >= 9) {
    const isNB = rxBuffer[0] === 0x5a && rxBuffer[1] === 0xa5;
    const isMi = rxBuffer[0] === 0x55 && rxBuffer[1] === 0xaa;
    if (!isNB && !isMi) {
      rxBuffer.shift();
      continue;
    }
    const payloadLen = rxBuffer[2];
    const totalLen = isNB ? payloadLen + 9 : payloadLen + 6;
    if (rxBuffer.length < totalLen) break;

    const frame = rxBuffer.splice(0, totalLen);
    log(`RX <- ${toHex(frame)}`);
    if (pendingResolve) {
      const resolve = pendingResolve;
      pendingResolve = null;
      resolve(new Uint8Array(frame));
    }
  }
}

async function sendAndWait(packet, timeoutMs = 1500) {
  if (!txChar) throw new Error("Nicht verbunden");
  log(`TX -> ${toHex(packet)}`);

  return new Promise(async (resolve, reject) => {
    const timer = setTimeout(() => {
      if (pendingResolve) {
        pendingResolve = null;
        reject(new Error("Timeout: Keine Antwort vom Scooter (evtl. Pairing/Verschlüsselung aktiv)"));
      }
    }, timeoutMs);

    pendingResolve = (frame) => {
      clearTimeout(timer);
      resolve(frame);
    };

    try {
      await txChar.writeValueWithoutResponse(packet);
    } catch {
      await txChar.writeValue(packet);
    }
  });
}

async function readRegister(dst, reg, readLen) {
  // src = 0x3E (App), cmd = 0x01 (Read)
  const pkt = buildNinebotPacket(0x3e, dst, 0x01, reg, [readLen]);
  if (demoMode) {
    const model = DEMO_MODELS[activeDemoModel] || DEMO_MODELS.g30;
    log(`TX -> ${toHex(pkt)}`);
    await new Promise((r) => setTimeout(r, 80));
    const demoPayloads = {
      0x10: Array.from(new TextEncoder().encode(model.sn)),
      0x1a: model.drv,
      0x68: model.ble,
      0x67: model.bms,
    };
    const payload = demoPayloads[reg] || new Array(readLen).fill(0);
    const resp = buildNinebotPacket(dst, 0x3e, 0x01, reg, payload);
    log(`RX <- ${toHex(resp)}`);
    return new Uint8Array(payload);
  }
  const resp = await sendAndWait(pkt);
  // Payload starts at index 7 for 5A A5 frame: [5A, A5, len, src, dst, cmd, arg, ...data, crcL, crcH]
  return resp.slice(7, resp.length - 2);
}

// ============================================================
// BLE Connect / Disconnect / Read Info
// ============================================================
connectBtn.addEventListener("click", async () => {
  try {
    log("Starte BLE-Gerätesuche...");
    const options = scanAllCheckbox.checked
      ? {
          acceptAllDevices: true,
          optionalServices: [NUS_SERVICE, MI_SERVICE],
        }
      : {
          filters: [
            { services: [NUS_SERVICE] },
            { namePrefix: "NB" },
            { namePrefix: "MIScooter" },
            { namePrefix: "Ninebot" },
          ],
          optionalServices: [NUS_SERVICE, MI_SERVICE],
        };

    bleDevice = await navigator.bluetooth.requestDevice(options);
    bleDevice.addEventListener("gattserverdisconnected", onDisconnected);

    devNameEl.textContent = bleDevice.name || "Unbekannt";
    log(`Verbinde mit "${bleDevice.name || bleDevice.id}"...`);

    bleServer = await bleDevice.gatt.connect();
    const services = await bleServer.getPrimaryServices();
    log(`Gefundene GATT Services: ${services.map((s) => s.uuid).join(", ")}`);

    const nus = await bleServer.getPrimaryService(NUS_SERVICE);
    txChar = await nus.getCharacteristic(NUS_TX);
    rxChar = await nus.getCharacteristic(NUS_RX);

    await rxChar.startNotifications();
    rxChar.addEventListener("characteristicvaluechanged", (e) => {
      const val = new Uint8Array(e.target.value.buffer);
      handleIncomingBytes(val);
    });

    setConnectedUI(true);
    log("BLE-Verbindung & Notifications aktiv!");
    await readScooterInfo();
  } catch (err) {
    log(`Fehler: ${err.message}`);
  }
});

demoBtn.addEventListener("click", async () => {
  demoMode = true;
  activeDemoModel = demoModelSelect.value || "g30";
  const model = DEMO_MODELS[activeDemoModel] || DEMO_MODELS.g30;
  devNameEl.textContent = `${model.label} (${model.bleName})`;
  log(`Demo-Modus gestartet: Verbinde mit "${model.bleName}"...`);
  await new Promise((r) => setTimeout(r, 200));
  log(`Gefundene GATT Services: ${NUS_SERVICE}`);
  setConnectedUI(true);
  log(`Demo-BLE-Verbindung (${model.label}) & Notifications aktiv!`);
  await readScooterInfo();
});

disconnectBtn.addEventListener("click", () => {
  if (demoMode) {
    demoMode = false;
    onDisconnected();
    return;
  }
  if (bleDevice && bleDevice.gatt.connected) {
    bleDevice.gatt.disconnect();
  }
});

refreshBtn.addEventListener("click", readScooterInfo);

function onDisconnected() {
  log("Verbindung getrennt.");
  setConnectedUI(false);
}

function setConnectedUI(connected) {
  statusPill.textContent = connected ? (demoMode ? "Demo verbunden" : "Verbunden") : "Getrennt";
  statusPill.className = `status-pill ${connected ? "connected" : "disconnected"}`;
  connectBtn.disabled = connected || !navigator.bluetooth;
  demoBtn.disabled = connected;
  disconnectBtn.disabled = !connected;
  refreshBtn.disabled = !connected;
  updateFlashButtonState();
}

async function readScooterInfo() {
  try {
    protoModeEl.textContent = "Ninebot Classic (5A A5)";
    // 1. Scooter-ID / Serial Number (Reg 0x10, 14 bytes)
    const snBytes = await readRegister(0x20, 0x10, 0x0e);
    const sn = new TextDecoder().decode(snBytes).replace(/\0/g, "").trim();
    scooterIdEl.textContent = sn || toHex(snBytes);
    log(`Scooter-ID ausgelesen: ${scooterIdEl.textContent}`);

    // 2. DRV Firmware Version (Reg 0x1A, 2 bytes)
    const drvBytes = await readRegister(0x20, 0x1a, 0x02);
    detectedDrvVersion = parseVersionBytes(drvBytes[0], drvBytes[1]);
    drvVersionEl.textContent = detectedDrvVersion;
    log(`DRV Firmware: ${detectedDrvVersion}`);

    // 3. BLE Firmware Version (Reg 0x68, 2 bytes)
    try {
      const bleBytes = await readRegister(0x21, 0x68, 0x02);
      bleVersionEl.textContent = parseVersionBytes(bleBytes[0], bleBytes[1]);
    } catch {
      bleVersionEl.textContent = "n/v";
    }

    // 4. BMS Firmware Version (Reg 0x67, 2 bytes)
    try {
      const bmsBytes = await readRegister(0x22, 0x67, 0x02);
      bmsVersionEl.textContent = parseVersionBytes(bmsBytes[0], bmsBytes[1]);
    } catch {
      bmsVersionEl.textContent = "n/v";
    }

    updateCompatibilityInfo();
  } catch (err) {
    protoModeEl.textContent = "Keine Klartext-Antwort";
    log(`Auslesen fehlgeschlagen: ${err.message}`);
    log("Hinweis: Neuere Ninebot-Modelle nutzen verschlüsseltes BLE-Pairing (Button-Bestätigung / NB-Crypto).");
  }
}

// ============================================================
// Firmware File Handling & IAP Flasher
// ============================================================
selectFileBtn.addEventListener("click", () => fwFileInput.click());

fwFileInput.addEventListener("change", (e) => {
  if (e.target.files.length > 0) loadFirmwareFile(e.target.files[0]);
});

dropZone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropZone.classList.add("dragover");
});

dropZone.addEventListener("dragleave", () => {
  dropZone.classList.remove("dragover");
});

dropZone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropZone.classList.remove("dragover");
  if (e.dataTransfer.files.length > 0) loadFirmwareFile(e.dataTransfer.files[0]);
});

async function loadFirmwareFile(file) {
  const buf = await file.arrayBuffer();
  loadedFirmware = {
    name: file.name,
    bytes: new Uint8Array(buf),
  };
  fwFilenameEl.textContent = file.name;
  fwSizeEl.textContent = `${(file.size / 1024).toFixed(1)} KB`;
  fwMetaEl.classList.remove("hidden");
  updateCompatibilityInfo();
  updateFlashButtonState();
  log(`Firmware geladen: ${file.name} (${file.size} Bytes)`);
}

function updateCompatibilityInfo() {
  if (!loadedFirmware) return;
  if (!detectedDrvVersion) {
    fwCompatEl.textContent = "Scooter noch nicht ausgelesen";
    return;
  }
  const majorMinor = detectedDrvVersion.split(".").slice(0, 2).join(".");
  if (loadedFirmware.name.includes(majorMinor)) {
    fwCompatEl.textContent = `Passend zu DRV ${detectedDrvVersion}`;
  } else {
    fwCompatEl.textContent = `Bitte manuell prüfen (Scooter: ${detectedDrvVersion})`;
  }
}

function updateFlashButtonState() {
  const isConnected = demoMode || (bleDevice && bleDevice.gatt.connected);
  const isDryRun = dryRunCheckbox.checked;
  flashBtn.disabled = !loadedFirmware || (!isConnected && !isDryRun);
}

demoFwBtn.addEventListener("click", () => {
  const model = DEMO_MODELS[activeDemoModel] || DEMO_MODELS.g30;
  const dummyBytes = new Uint8Array(4096);
  for (let i = 0; i < dummyBytes.length; i++) dummyBytes[i] = i & 0xff;
  loadedFirmware = {
    name: model.fwName,
    bytes: dummyBytes,
  };
  fwFilenameEl.textContent = loadedFirmware.name;
  fwSizeEl.textContent = `${(dummyBytes.length / 1024).toFixed(1)} KB`;
  fwMetaEl.classList.remove("hidden");
  updateCompatibilityInfo();
  updateFlashButtonState();
  log(`Demo-Firmware geladen: ${loadedFirmware.name} (${dummyBytes.length} Bytes)`);
});

dryRunCheckbox.addEventListener("change", updateFlashButtonState);

flashBtn.addEventListener("click", async () => {
  if (!loadedFirmware) return;
  const isDryRun = dryRunCheckbox.checked || demoMode;

  if (!isDryRun) {
    const ok = confirm(
      `WARNUNG: Möchtest du "${loadedFirmware.name}" wirklich auf den Scooter flashen?`
    );
    if (!ok) return;
  }

  flashBtn.disabled = true;
  flashProgressWrap.classList.remove("hidden");
  const data = loadedFirmware.bytes;
  const chunkSize = 128;
  const totalChunks = Math.ceil(data.length / chunkSize);

  log(`Starte ${isDryRun ? "DRY-RUN" : "ECHTEN"} Flash (${totalChunks} Blöcke)...`);

  try {
    // IAP Begin (cmd 0x07)
    const sizeBytes = [
      data.length & 0xff,
      (data.length >> 8) & 0xff,
      (data.length >> 16) & 0xff,
      (data.length >> 24) & 0xff,
    ];
    const beginPkt = buildNinebotPacket(0x3e, 0x20, 0x07, 0x00, sizeBytes);
    if (isDryRun) {
      log(`[DRY-RUN] IAP Begin: ${toHex(beginPkt)}`);
    } else {
      await sendAndWait(beginPkt, 3000);
    }

    // IAP Data Chunks (cmd 0x08)
    for (let i = 0; i < totalChunks; i++) {
      const slice = data.slice(i * chunkSize, (i + 1) * chunkSize);
      const pkt = buildNinebotPacket(0x3e, 0x20, 0x08, i & 0xff, Array.from(slice));
      if (isDryRun) {
        if (i === 0 || i === totalChunks - 1) {
          log(`[DRY-RUN] Chunk ${i + 1}/${totalChunks} (${slice.length} B)`);
        }
        await new Promise((r) => setTimeout(r, 15));
      } else {
        await sendAndWait(pkt, 2000);
      }
      const pct = Math.round(((i + 1) / totalChunks) * 100);
      flashProgressFill.style.width = `${pct}%`;
      flashProgressText.textContent = `${pct}%`;
    }

    // IAP Reset (cmd 0x0A)
    const resetPkt = buildNinebotPacket(0x3e, 0x20, 0x0a, 0x00, []);
    if (isDryRun) {
      log(`[DRY-RUN] IAP Reset: ${toHex(resetPkt)}`);
    } else {
      await sendAndWait(resetPkt, 2000);
    }

    log(isDryRun ? "Dry-Run erfolgreich abgeschlossen!" : "Flash abgeschlossen!");
  } catch (err) {
    log(`Flash-Fehler: ${err.message}`);
  } finally {
    updateFlashButtonState();
  }
});
