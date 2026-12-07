// ============================================================
// 1. Private Access Gate (SHA-256 PIN Check)
// ============================================================
const DEFAULT_PIN = "2468";

const authGate = document.getElementById("auth-gate");
const disclaimerModal = document.getElementById("disclaimer-modal");
const vehicleScreen = document.getElementById("vehicle-screen");
const appEl = document.getElementById("app");

const authForm = document.getElementById("auth-form");
const pinInput = document.getElementById("pin-input");
const authError = document.getElementById("auth-error");

async function sha256(text) {
  const data = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function lockApp() {
  sessionStorage.removeItem("nb_unlocked");
  sessionStorage.removeItem("nb_disclaimer_ok");
  authGate.classList.remove("hidden");
  disclaimerModal.classList.add("hidden");
  vehicleScreen.classList.add("hidden");
  appEl.classList.add("hidden");
  pinInput.value = "";
}

document.getElementById("lock-btn-1").addEventListener("click", lockApp);
document.getElementById("lock-btn-2").addEventListener("click", lockApp);

authForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const entered = pinInput.value.trim();
  if ((await sha256(entered)) === (await sha256(DEFAULT_PIN))) {
    authError.classList.add("hidden");
    sessionStorage.setItem("nb_unlocked", "1");
    authGate.classList.add("hidden");
    startAfterAuth();
  } else {
    authError.classList.remove("hidden");
  }
});

// ============================================================
// 2. Mandatory Legal & Liability Modals (Video-Style Flow)
// ============================================================
const modalStepBadge = document.getElementById("modal-step-badge");
const modalTitle = document.getElementById("modal-title");
const modalBody = document.getElementById("modal-body");
const modalAcceptBtn = document.getElementById("modal-accept-btn");
const modalExitBtn = document.getElementById("modal-exit-btn");

let disclaimerStep = 1;
let countdownTimer = null;

const DISCLAIMER_STEPS = {
  1: {
    badge: "Schritt 1 von 2",
    title: "Wichtiger Hinweis zur Nutzung (Deutschland)",
    btnText: "OK",
    html: `
      <h3>Kein Betrieb im öffentlichen Straßenverkehr</h3>
      <p>Jede Veränderung der Firmware oder Höchstgeschwindigkeit über 20 km/h führt zum sofortigen Erlöschen der Allgemeinen Betriebserlaubnis (ABE) und des Versicherungsschutzes.</p>
      <h3>Straf- und Bußgeldrisiken</h3>
      <p>Das Fahren eines modifizierten E-Scooters im öffentlichen Straßenverkehr ist unzulässig und kann als Straftat (z. B. Fahren ohne Versicherungsschutz nach § 6 PflVG) verfolgt werden.</p>
      <h3>Ausschließlich Privatgelände</h3>
      <p>Dieses Tool darf ausschließlich auf abgesperrtem, nicht öffentlichem Privatgelände und zu Test- oder Diagnosezwecken verwendet werden.</p>
    `,
  },
  2: {
    badge: "Schritt 2 von 2",
    title: "Haftungsausschluss (Disclaimer)",
    btnText: "Ich verstehe und akzeptiere",
    html: `
      <h3>Keine Haftung durch den Betreiber</h3>
      <p>Die Nutzung dieses Tools erfolgt vollständig auf eigene Gefahr. Der Betreiber übernimmt <strong>keinerlei Haftung</strong> für Hardwareschäden (z. B. Brick von Controller/Dashboard/Akku), Datenverlust, Unfälle, Personenschäden oder rechtliche Folgen.</p>
      <h3>Volle Eigenverantwortung</h3>
      <p>Du bist allein verantwortlich für alle von dir hochgeladenen Firmware-Dateien (CFW) und sämtliche Änderungen an deinem Fahrzeug. Prüfe vor dem Flashen immer, ob die Datei exakt zu deiner DRV-Version passt.</p>
      <h3>Keine Rechtsberatung</h3>
      <p>Alle Hinweise dienen nur der allgemeinen Information und stellen keine Rechtsberatung dar.</p>
    `,
  },
};

function showDisclaimerStep(step) {
  disclaimerStep = step;
  const cfg = DISCLAIMER_STEPS[step];
  modalStepBadge.textContent = cfg.badge;
  modalTitle.textContent = cfg.title;
  modalBody.innerHTML = cfg.html;
  disclaimerModal.classList.remove("hidden");

  if (countdownTimer) clearInterval(countdownTimer);
  let seconds = 5;
  modalAcceptBtn.disabled = true;
  modalAcceptBtn.textContent = `Bitte lesen (${seconds})`;

  countdownTimer = setInterval(() => {
    seconds -= 1;
    if (seconds <= 0) {
      clearInterval(countdownTimer);
      countdownTimer = null;
      modalAcceptBtn.disabled = false;
      modalAcceptBtn.textContent = cfg.btnText;
    } else {
      modalAcceptBtn.textContent = `Bitte lesen (${seconds})`;
    }
  }, 1000);
}

modalAcceptBtn.addEventListener("click", () => {
  if (disclaimerStep === 1) {
    showDisclaimerStep(2);
  } else {
    sessionStorage.setItem("nb_disclaimer_ok", "1");
    disclaimerModal.classList.add("hidden");
    showVehicleSelector();
  }
});

modalExitBtn.addEventListener("click", () => {
  if (countdownTimer) clearInterval(countdownTimer);
  lockApp();
});

function startAfterAuth() {
  if (sessionStorage.getItem("nb_disclaimer_ok") === "1") {
    showVehicleSelector();
  } else {
    showDisclaimerStep(1);
  }
}

if (sessionStorage.getItem("nb_unlocked") === "1") {
  authGate.classList.add("hidden");
  startAfterAuth();
}

// ============================================================
// 3. Vehicle Selector (Beginner-Friendly + Demo Models)
// ============================================================
const VEHICLES = [
  {
    id: "g30",
    name: "Ninebot Max G30 / G30D / G30P",
    sub: "Klassisches Ninebot-Protokoll • Demo verfügbar",
    bleName: "NBG30Max_Demo",
    sn: "N4GSD2140K0123",
    drv: [0x63, 0x01],
    ble: [0x17, 0x01],
    bms: [0x58, 0x01],
    fwName: "CFW_Max_G30_DRV1.6.3_Demo.bin",
  },
  {
    id: "g3",
    name: "Ninebot Max G3 / G3 D",
    sub: "Neues Modell • Demo verfügbar",
    bleName: "NBMaxG3_Demo",
    sn: "N5G3D2510A0842",
    drv: [0x82, 0x01],
    ble: [0x24, 0x01],
    bms: [0x71, 0x01],
    fwName: "CFW_Max_G3_DRV1.8.2_Demo.bin",
  },
  {
    id: "g2",
    name: "Ninebot Max G2 / G2 D",
    sub: "G-Serie",
    bleName: "NBMaxG2_Demo",
    sn: "N5G2D2405B0311",
    drv: [0x76, 0x01],
    ble: [0x21, 0x01],
    bms: [0x62, 0x01],
    fwName: "CFW_Max_G2_DRV1.7.6_Demo.bin",
  },
  {
    id: "f2",
    name: "Ninebot F2 / F2 Plus / F2 Pro",
    sub: "F2-Serie",
    bleName: "NBF2Pro_Demo",
    sn: "N5F2D2411C0199",
    drv: [0x54, 0x01],
    ble: [0x19, 0x01],
    bms: [0x51, 0x01],
    fwName: "CFW_F2_DRV1.5.4_Demo.bin",
  },
  {
    id: "f40",
    name: "Ninebot F20 / F30 / F40",
    sub: "F-Serie",
    bleName: "NBF40_Demo",
    sn: "N4F4D2209A0501",
    drv: [0x42, 0x05],
    ble: [0x12, 0x01],
    bms: [0x45, 0x01],
    fwName: "CFW_F40_DRV5.4.2_Demo.bin",
  },
  {
    id: "e2",
    name: "Ninebot E2 / E2 Plus / E2 Pro",
    sub: "E2-Serie",
    bleName: "NBE2Pro_Demo",
    sn: "N5E2D2402K0088",
    drv: [0x31, 0x01],
    ble: [0x14, 0x01],
    bms: [0x40, 0x01],
    fwName: "CFW_E2_DRV1.3.1_Demo.bin",
  },
  {
    id: "d-series",
    name: "Ninebot D18 / D28 / D38",
    sub: "D-Serie",
    bleName: "NBD38_Demo",
    sn: "N4D3D2204K0712",
    drv: [0x29, 0x01],
    ble: [0x10, 0x01],
    bms: [0x38, 0x01],
    fwName: "CFW_D38_DRV1.2.9_Demo.bin",
  },
];

const vehicleSearch = document.getElementById("vehicle-search");
const vehicleList = document.getElementById("vehicle-list");
const globalDemoToggle = document.getElementById("global-demo-toggle");
const selectedVehicleTitle = document.getElementById("selected-vehicle-title");
const backToVehiclesBtn = document.getElementById("back-to-vehicles-btn");

let selectedVehicle = VEHICLES[0];

function renderVehicleList(filter = "") {
  const q = filter.trim().toLowerCase();
  const filtered = VEHICLES.filter(
    (v) => v.name.toLowerCase().includes(q) || v.sub.toLowerCase().includes(q)
  );
  vehicleList.innerHTML = "";
  for (const v of filtered) {
    const btn = document.createElement("button");
    btn.className = "vehicle-item";
    btn.type = "button";
    btn.innerHTML = `
      <div>
        <div class="vehicle-name">${v.name}</div>
        <div class="vehicle-sub">${v.sub}</div>
      </div>
      <span class="vehicle-tag">${globalDemoToggle.checked ? "Demo öffnen →" : "Auswählen →"}</span>
    `;
    btn.addEventListener("click", () => selectVehicle(v));
    vehicleList.appendChild(btn);
  }
}

vehicleSearch.addEventListener("input", () => renderVehicleList(vehicleSearch.value));
globalDemoToggle.addEventListener("change", () => {
  renderVehicleList(vehicleSearch.value);
  updateDemoUI();
});

function showVehicleSelector() {
  vehicleScreen.classList.remove("hidden");
  appEl.classList.add("hidden");
  renderVehicleList(vehicleSearch.value);
}

function selectVehicle(vehicle) {
  selectedVehicle = vehicle;
  selectedVehicleTitle.textContent = vehicle.name;
  vehicleScreen.classList.add("hidden");
  appEl.classList.remove("hidden");
  updateDemoUI();
  updateFlashButtonState();
}

backToVehiclesBtn.addEventListener("click", () => {
  if (demoMode) {
    demoMode = false;
    onDisconnected();
  } else if (bleDevice && bleDevice.gatt.connected) {
    bleDevice.gatt.disconnect();
  }
  showVehicleSelector();
});

// ============================================================
// 4. Web Bluetooth & Ninebot Protocol Logic
// ============================================================
const NUS_SERVICE = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const NUS_TX = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";
const NUS_RX = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
const MI_SERVICE = 0xfe95;

const connectBtn = document.getElementById("connect-btn");
const demoConnectBtn = document.getElementById("demo-connect-btn");
const disconnectBtn = document.getElementById("disconnect-btn");
const refreshBtn = document.getElementById("refresh-btn");
const scanAllCheckbox = document.getElementById("scan-all-checkbox");
const browserWarning = document.getElementById("browser-warning");
const statusPill = document.getElementById("status-pill");
const connectHint = document.getElementById("connect-hint");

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
const liabilityFlashCheckbox = document.getElementById("liability-flash-checkbox");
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

let bleDevice = null;
let bleServer = null;
let txChar = null;
let rxChar = null;
let loadedFirmware = null;
let detectedDrvVersion = null;
let rxBuffer = [];
let pendingResolve = null;
let demoMode = false;

function updateDemoUI() {
  const isDemoWanted = globalDemoToggle.checked;
  demoConnectBtn.classList.toggle("hidden", !isDemoWanted);
  connectBtn.classList.toggle("hidden", isDemoWanted);
  connectHint.textContent = isDemoWanted
    ? `Demo-Modus aktiv: Klicke auf „Demo-Scooter verbinden“, um ${selectedVehicle.name} zu simulieren.`
    : "Schalte deinen E-Scooter ein, aktiviere Bluetooth auf deinem Gerät und klicke auf „Scooter per Bluetooth verbinden“.";
}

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

function buildNinebotPacket(src, dst, cmd, arg, payload = []) {
  const len = payload.length;
  const body = [len, src, dst, cmd, arg, ...payload];
  let sum = 0;
  for (const b of body) sum += b;
  const crc = (~sum) & 0xffff;
  return new Uint8Array([0x5a, 0xa5, ...body, crc & 0xff, (crc >> 8) & 0xff]);
}

function parseVersionBytes(b0, b1) {
  const major = b1 & 0x0f;
  const minor = (b0 >> 4) & 0x0f;
  const patch = b0 & 0x0f;
  return `${major}.${minor}.${patch}`;
}

function handleIncomingBytes(chunk) {
  for (const b of chunk) rxBuffer.push(b);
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
  const pkt = buildNinebotPacket(0x3e, dst, 0x01, reg, [readLen]);
  if (demoMode) {
    log(`TX -> ${toHex(pkt)}`);
    await new Promise((r) => setTimeout(r, 80));
    const demoPayloads = {
      0x10: Array.from(new TextEncoder().encode(selectedVehicle.sn)),
      0x1a: selectedVehicle.drv,
      0x68: selectedVehicle.ble,
      0x67: selectedVehicle.bms,
    };
    const payload = demoPayloads[reg] || new Array(readLen).fill(0);
    const resp = buildNinebotPacket(dst, 0x3e, 0x01, reg, payload);
    log(`RX <- ${toHex(resp)}`);
    return new Uint8Array(payload);
  }
  const resp = await sendAndWait(pkt);
  return resp.slice(7, resp.length - 2);
}

connectBtn.addEventListener("click", async () => {
  try {
    log("Starte BLE-Gerätesuche...");
    const options = scanAllCheckbox.checked
      ? { acceptAllDevices: true, optionalServices: [NUS_SERVICE, MI_SERVICE] }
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
      handleIncomingBytes(new Uint8Array(e.target.value.buffer));
    });

    setConnectedUI(true);
    log("BLE-Verbindung & Notifications aktiv!");
    await readScooterInfo();
  } catch (err) {
    log(`Fehler: ${err.message}`);
  }
});

demoConnectBtn.addEventListener("click", async () => {
  demoMode = true;
  devNameEl.textContent = `${selectedVehicle.name} (${selectedVehicle.bleName})`;
  log(`Demo-Modus gestartet: Verbinde mit "${selectedVehicle.bleName}"...`);
  await new Promise((r) => setTimeout(r, 200));
  log(`Gefundene GATT Services: ${NUS_SERVICE}`);
  setConnectedUI(true);
  log(`Demo-BLE-Verbindung (${selectedVehicle.name}) aktiv!`);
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
  demoConnectBtn.disabled = connected;
  disconnectBtn.disabled = !connected;
  refreshBtn.disabled = !connected;
  updateFlashButtonState();
}

async function readScooterInfo() {
  try {
    protoModeEl.textContent = demoMode ? "Demo-Protokoll (5A A5)" : "Ninebot Classic (5A A5)";
    const snBytes = await readRegister(0x20, 0x10, 0x0e);
    const sn = new TextDecoder().decode(snBytes).replace(/\0/g, "").trim();
    scooterIdEl.textContent = sn || toHex(snBytes);

    const drvBytes = await readRegister(0x20, 0x1a, 0x02);
    detectedDrvVersion = parseVersionBytes(drvBytes[0], drvBytes[1]);
    drvVersionEl.textContent = detectedDrvVersion;

    try {
      const bleBytes = await readRegister(0x21, 0x68, 0x02);
      bleVersionEl.textContent = parseVersionBytes(bleBytes[0], bleBytes[1]);
    } catch {
      bleVersionEl.textContent = "n/v";
    }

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
    log("Hinweis: Neuere Ninebot-Modelle nutzen verschlüsseltes BLE-Pairing.");
  }
}

// ============================================================
// 5. Firmware File Handling & IAP Flasher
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
  loadedFirmware = { name: file.name, bytes: new Uint8Array(buf) };
  fwFilenameEl.textContent = file.name;
  fwSizeEl.textContent = `${(file.size / 1024).toFixed(1)} KB`;
  fwMetaEl.classList.remove("hidden");
  updateCompatibilityInfo();
  updateFlashButtonState();
  log(`Firmware geladen: ${file.name} (${file.size} Bytes)`);
}

demoFwBtn.addEventListener("click", () => {
  const dummyBytes = new Uint8Array(4096);
  for (let i = 0; i < dummyBytes.length; i++) dummyBytes[i] = i & 0xff;
  loadedFirmware = { name: selectedVehicle.fwName, bytes: dummyBytes };
  fwFilenameEl.textContent = loadedFirmware.name;
  fwSizeEl.textContent = `${(dummyBytes.length / 1024).toFixed(1)} KB`;
  fwMetaEl.classList.remove("hidden");
  updateCompatibilityInfo();
  updateFlashButtonState();
  log(`Demo-Firmware geladen: ${loadedFirmware.name}`);
});

function updateCompatibilityInfo() {
  if (!loadedFirmware) return;
  if (!detectedDrvVersion) {
    fwCompatEl.textContent = "Scooter noch nicht ausgelesen";
    return;
  }
  const majorMinor = detectedDrvVersion.split(".").slice(0, 2).join(".");
  fwCompatEl.textContent = loadedFirmware.name.includes(majorMinor)
    ? `Passend zu DRV ${detectedDrvVersion}`
    : `Bitte manuell prüfen (Scooter: ${detectedDrvVersion})`;
}

function updateFlashButtonState() {
  const isConnected = demoMode || (bleDevice && bleDevice.gatt.connected);
  const isDryRun = dryRunCheckbox.checked;
  const liabilityAccepted = liabilityFlashCheckbox.checked;
  flashBtn.disabled = !loadedFirmware || !liabilityAccepted || (!isConnected && !isDryRun);
}

dryRunCheckbox.addEventListener("change", updateFlashButtonState);
liabilityFlashCheckbox.addEventListener("change", updateFlashButtonState);

flashBtn.addEventListener("click", async () => {
  if (!loadedFirmware || !liabilityFlashCheckbox.checked) return;
  const isDryRun = dryRunCheckbox.checked || demoMode;

  if (!isDryRun) {
    const ok = confirm(
      `WARNUNG: Möchtest du "${loadedFirmware.name}" wirklich auf deinen Scooter flashen? Auf eigene Gefahr!`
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
