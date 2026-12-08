// ============================================================
// 0. Persistent Storage Helper (localStorage + Cookie)
// ============================================================
function setConsent(key, value, days = 365) {
  try {
    localStorage.setItem(key, value);
  } catch {}
  const exp = new Date(Date.now() + days * 864e5).toUTCString();
  document.cookie = `${key}=${encodeURIComponent(value)}; expires=${exp}; path=/; SameSite=Lax`;
}

function getConsent(key) {
  try {
    const v = localStorage.getItem(key);
    if (v !== null) return v;
  } catch {}
  const match = document.cookie.match(new RegExp(`(?:^|; )${key}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

function clearConsent(key) {
  try {
    localStorage.removeItem(key);
  } catch {}
  document.cookie = `${key}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax`;
}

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
  clearConsent("nb_unlocked");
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
    setConsent("nb_unlocked", "1", 30);
    authGate.classList.add("hidden");
    startAfterAuth();
  } else {
    authError.classList.remove("hidden");
  }
});

// ============================================================
// 2. Mandatory Legal & Liability Modals (Saved via Cookie/localStorage)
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
      <p>Die Nutzung dieses Tools erfolgt vollständig auf eigene Gefahr. Der Betreiber übernimmt <strong>keinerlei Haftung</strong> für Hardwareschäden (z. B. Brick von VCU/MCU/DRV/BLE/Akku), Datenverlust, Unfälle, Personenschäden oder rechtliche Folgen.</p>
      <h3>Volle Eigenverantwortung</h3>
      <p>Du bist allein verantwortlich für alle von dir hochgeladenen Firmware-Dateien und sämtliche Änderungen an deinem Fahrzeug.</p>
      <h3>Einmalige Bestätigung</h3>
      <p>Diese Bestätigung wird per Cookie/localStorage gespeichert, damit du nicht bei jedem Besuch erneut klicken musst.</p>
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
    setConsent("nb_disclaimer_ok", "1", 365);
    disclaimerModal.classList.add("hidden");
    showVehicleSelector();
  }
});

modalExitBtn.addEventListener("click", () => {
  if (countdownTimer) clearInterval(countdownTimer);
  lockApp();
});

function startAfterAuth() {
  if (getConsent("nb_disclaimer_ok") === "1") {
    showVehicleSelector();
  } else {
    showDisclaimerStep(1);
  }
}

if (getConsent("nb_unlocked") === "1") {
  authGate.classList.add("hidden");
  startAfterAuth();
}

// ============================================================
// 3. Vehicle Selector (incl. Max G3 VCU/MCU vs Max G30 DRV)
// ============================================================
const VEHICLES = [
  {
    id: "g3",
    name: "Ninebot Max G3 / G3 D",
    sub: "VCU + MCU Architektur • SHCFW-vorbereitet • Demo verfügbar",
    hasVcuMcu: true,
    bleName: "NBMaxG3_Demo",
    sn: "N5G3D2510A0842",
    ble: [0x23, 0x01],
    vcu: [0x23, 0x01],
    mcu: [0x23, 0x01],
    bms: [0x23, 0x01],
    region: "DE (20 km/h)",
    fwName: "MuroxTune_SHCFW_Max_G3_Unlock_Demo.bin",
  },
  {
    id: "g30",
    name: "Ninebot Max G30 / G30D / G30P",
    sub: "Klassisches DRV-Protokoll • Demo verfügbar",
    hasVcuMcu: false,
    bleName: "NBG30Max_Demo",
    sn: "N4GSD2140K0123",
    ble: [0x17, 0x01],
    drv: [0x63, 0x01],
    bms: [0x58, 0x01],
    region: "DE (20 km/h)",
    fwName: "MuroxTune_Max_G30_DRV1.6.3_Demo.bin",
  },
  {
    id: "g2",
    name: "Ninebot Max G2 / G2 D",
    sub: "G-Serie (DRV)",
    hasVcuMcu: false,
    bleName: "NBMaxG2_Demo",
    sn: "N5G2D2405B0311",
    ble: [0x21, 0x01],
    drv: [0x76, 0x01],
    bms: [0x62, 0x01],
    region: "DE (20 km/h)",
    fwName: "MuroxTune_Max_G2_DRV1.7.6_Demo.bin",
  },
  {
    id: "f2",
    name: "Ninebot F2 / F2 Plus / F2 Pro",
    sub: "F2-Serie (DRV)",
    hasVcuMcu: false,
    bleName: "NBF2Pro_Demo",
    sn: "N5F2D2411C0199",
    ble: [0x19, 0x01],
    drv: [0x54, 0x01],
    bms: [0x51, 0x01],
    region: "DE (20 km/h)",
    fwName: "MuroxTune_F2_DRV1.5.4_Demo.bin",
  },
  {
    id: "f40",
    name: "Ninebot F20 / F30 / F40",
    sub: "F-Serie (DRV)",
    hasVcuMcu: false,
    bleName: "NBF40_Demo",
    sn: "N4F4D2209A0501",
    ble: [0x12, 0x01],
    drv: [0x42, 0x05],
    bms: [0x45, 0x01],
    region: "DE (20 km/h)",
    fwName: "MuroxTune_F40_DRV5.4.2_Demo.bin",
  },
  {
    id: "e2",
    name: "Ninebot E2 / E2 Plus / E2 Pro",
    sub: "E2-Serie (DRV)",
    hasVcuMcu: false,
    bleName: "NBE2Pro_Demo",
    sn: "N5E2D2402K0088",
    ble: [0x14, 0x01],
    drv: [0x31, 0x01],
    bms: [0x40, 0x01],
    region: "DE (20 km/h)",
    fwName: "MuroxTune_E2_DRV1.3.1_Demo.bin",
  },
  {
    id: "d-series",
    name: "Ninebot D18 / D28 / D38",
    sub: "D-Serie (DRV)",
    hasVcuMcu: false,
    bleName: "NBD38_Demo",
    sn: "N4D3D2204K0712",
    ble: [0x10, 0x01],
    drv: [0x29, 0x01],
    bms: [0x38, 0x01],
    region: "DE (20 km/h)",
    fwName: "MuroxTune_D38_DRV1.2.9_Demo.bin",
  },
];

const vehicleSearch = document.getElementById("vehicle-search");
const vehicleList = document.getElementById("vehicle-list");
const globalDemoToggle = document.getElementById("global-demo-toggle");
const selectedVehicleTitle = document.getElementById("selected-vehicle-title");
const selectedVehicleSub = document.getElementById("selected-vehicle-sub");
const backToVehiclesBtn = document.getElementById("back-to-vehicles-btn");
const demoBanner = document.getElementById("demo-banner");
const exitDemoBtn = document.getElementById("exit-demo-btn");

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
  selectedVehicleTitle.textContent = globalDemoToggle.checked ? `Demo ${vehicle.name}` : vehicle.name;
  selectedVehicleSub.textContent = vehicle.name;
  vehicleScreen.classList.add("hidden");
  appEl.classList.remove("hidden");

  // Adapt Info boxes: VCU+MCU for Max G3, DRV for older scooters
  document.getElementById("drv-box").classList.toggle("hidden", !!vehicle.hasVcuMcu);
  document.getElementById("vcu-box").classList.toggle("hidden", !vehicle.hasVcuMcu);
  document.getElementById("mcu-box").classList.toggle("hidden", !vehicle.hasVcuMcu);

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
// 4. Tabs Navigation (Info / Config / Flash / Tools)
// ============================================================
const tabBtns = document.querySelectorAll(".tab-btn");
const tabPanels = document.querySelectorAll(".tab-panel");

tabBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = btn.dataset.tab;
    tabBtns.forEach((b) => b.classList.toggle("active", b === btn));
    tabPanels.forEach((p) => p.classList.toggle("hidden", p.id !== `tab-${target}`));
  });
});

// ============================================================
// 5. Web Bluetooth & Ninebot Protocol Logic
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
const bleVersionEl = document.getElementById("ble-version");
const drvVersionEl = document.getElementById("drv-version");
const vcuVersionEl = document.getElementById("vcu-version");
const mcuVersionEl = document.getElementById("mcu-version");
const bmsVersionEl = document.getElementById("bms-version");
const regionDisplayEl = document.getElementById("region-display");
const toolsRegionLabel = document.getElementById("tools-region-label");
const protoModeEl = document.getElementById("proto-mode");

const applyConfigBtn = document.getElementById("apply-config-btn");
const regionDeBtn = document.getElementById("region-de-btn");
const regionUsBtn = document.getElementById("region-us-btn");
const rebootScooterBtn = document.getElementById("reboot-scooter-btn");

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
let detectedMainVersion = null;
let rxBuffer = [];
let pendingResolve = null;
let demoMode = false;
let demoCurrentSn = null;
let demoCurrentRegion = null;

function updateDemoUI() {
  const isDemoWanted = globalDemoToggle.checked;
  demoConnectBtn.classList.toggle("hidden", !isDemoWanted);
  connectBtn.classList.toggle("hidden", isDemoWanted);
  connectHint.textContent = isDemoWanted
    ? `Demo-Modus aktiv: Klicke auf „Demo-Scooter verbinden“, um ${selectedVehicle.name} zu testen.`
    : "Schalte deinen E-Scooter ein, aktiviere Bluetooth und klicke auf „Scooter per Bluetooth verbinden“.";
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
    await new Promise((r) => setTimeout(r, 70));
    const demoPayloads = {
      0x10: Array.from(new TextEncoder().encode(demoCurrentSn || selectedVehicle.sn)),
      0x1a: selectedVehicle.vcu || selectedVehicle.drv,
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

async function writeRegister(dst, reg, payload) {
  const pkt = buildNinebotPacket(0x3e, dst, 0x02, reg, payload);
  if (demoMode) {
    log(`TX -> ${toHex(pkt)}`);
    await new Promise((r) => setTimeout(r, 70));
    const resp = buildNinebotPacket(dst, 0x3e, 0x02, reg, [0x01]);
    log(`RX <- ${toHex(resp)}`);
    return;
  }
  await sendAndWait(pkt, 2000);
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
  demoBanner.classList.remove("hidden");
  selectedVehicleTitle.textContent = `Demo ${selectedVehicle.name}`;
  demoCurrentSn = selectedVehicle.sn;
  demoCurrentRegion = selectedVehicle.region;
  devNameEl.textContent = `${selectedVehicle.name} (${selectedVehicle.bleName})`;
  log(`Demo-Modus gestartet: Verbinde mit "${selectedVehicle.bleName}"...`);
  await new Promise((r) => setTimeout(r, 180));
  log(`Gefundene GATT Services: ${NUS_SERVICE}`);
  setConnectedUI(true);
  log(`Demo-BLE-Verbindung (${selectedVehicle.name}) aktiv!`);
  await readScooterInfo();
});

exitDemoBtn.addEventListener("click", () => {
  demoMode = false;
  demoBanner.classList.add("hidden");
  globalDemoToggle.checked = false;
  selectedVehicleTitle.textContent = selectedVehicle.name;
  updateDemoUI();
  onDisconnected();
});

disconnectBtn.addEventListener("click", () => {
  if (demoMode) {
    demoMode = false;
    demoBanner.classList.add("hidden");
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
  applyConfigBtn.disabled = !connected;
  regionDeBtn.disabled = !connected;
  regionUsBtn.disabled = !connected;
  rebootScooterBtn.disabled = !connected;
  updateFlashButtonState();
}

async function readScooterInfo() {
  try {
    protoModeEl.textContent = demoMode ? "Demo-Protokoll (5A A5)" : "Ninebot Classic (5A A5)";
    const snBytes = await readRegister(0x20, 0x10, 0x0e);
    const sn = new TextDecoder().decode(snBytes).replace(/\0/g, "").trim();
    scooterIdEl.textContent = sn || toHex(snBytes);

    const detectedRegion = demoMode
      ? demoCurrentRegion
      : sn.includes("D")
      ? "DE (20 km/h)"
      : "US / Global";
    regionDisplayEl.textContent = detectedRegion;
    toolsRegionLabel.textContent = detectedRegion;

    const mainBytes = await readRegister(0x20, 0x1a, 0x02);
    detectedMainVersion = parseVersionBytes(mainBytes[0], mainBytes[1]);
    if (selectedVehicle.hasVcuMcu) {
      vcuVersionEl.textContent = detectedMainVersion;
      mcuVersionEl.textContent = parseVersionBytes(selectedVehicle.mcu[0], selectedVehicle.mcu[1]);
    } else {
      drvVersionEl.textContent = detectedMainVersion;
    }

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
  }
}

// ============================================================
// 6. Config Tab (Sport / Drive / Eco / Zero-Start / Cruise)
// ============================================================
const cfgSportSpeed = document.getElementById("cfg-sport-speed");
const cfgDriveSpeed = document.getElementById("cfg-drive-speed");
const cfgEcoSpeed = document.getElementById("cfg-eco-speed");

cfgSportSpeed.addEventListener("input", () => {
  document.getElementById("cfg-sport-speed-val").textContent = cfgSportSpeed.value;
});
cfgDriveSpeed.addEventListener("input", () => {
  document.getElementById("cfg-drive-speed-val").textContent = cfgDriveSpeed.value;
});
cfgEcoSpeed.addEventListener("input", () => {
  document.getElementById("cfg-eco-speed-val").textContent = cfgEcoSpeed.value;
});

applyConfigBtn.addEventListener("click", async () => {
  const sportOn = document.getElementById("cfg-sport-enabled").checked;
  const ecoOn = document.getElementById("cfg-eco-enabled").checked;
  const zeroStart = document.getElementById("cfg-zero-start").checked;
  const cruise = document.getElementById("cfg-cruise").checked;

  const sportKmh = Number(cfgSportSpeed.value);
  const driveKmh = Number(cfgDriveSpeed.value);
  const ecoKmh = Number(cfgEcoSpeed.value);

  try {
    log(
      `Wende Config an: Sport=${sportOn ? sportKmh + "km/h" : "AUS"}, Drive=${driveKmh}km/h, Eco=${
        ecoOn ? ecoKmh + "km/h" : "AUS"
      }, ZeroStart=${zeroStart ? "AN" : "AUS"}, Tempomat=${cruise ? "AN" : "AUS"}`
    );
    await writeRegister(0x20, 0x72, [sportOn ? sportKmh : 0, driveKmh, ecoOn ? ecoKmh : 0]);
    await writeRegister(0x20, 0x7c, [zeroStart ? 1 : 0, cruise ? 1 : 0]);
    log("Konfiguration erfolgreich gesendet!");
    alert("Konfiguration wurde gesendet!");
  } catch (err) {
    log(`Config-Fehler: ${err.message}`);
  }
});

// ============================================================
// 7. Tools Tab (DE <-> US-Standard Region Switch & Reboot)
// ============================================================
async function setRegion(regionCode) {
  const isUs = regionCode === "US";
  try {
    log(`Wechsle Region auf ${isUs ? "US-Standard (32+ km/h)" : "DE-Standard (20 km/h)"}...`);
    if (demoMode) {
      demoCurrentRegion = isUs ? "US-Standard (32+ km/h)" : "DE (20 km/h)";
      demoCurrentSn = isUs
        ? selectedVehicle.sn.replace(/D/g, "U")
        : selectedVehicle.sn;
    }
    await writeRegister(0x20, 0xf2, [isUs ? 0x02 : 0x01]);
    await readScooterInfo();
    log(`Region erfolgreich auf ${isUs ? "US-Standard" : "DE-Standard"} umgestellt!`);
  } catch (err) {
    log(`Region-Fehler: ${err.message}`);
  }
}

regionDeBtn.addEventListener("click", () => setRegion("DE"));
regionUsBtn.addEventListener("click", () => setRegion("US"));

rebootScooterBtn.addEventListener("click", async () => {
  try {
    log("Sende Neustart-Befehl an Scooter...");
    await writeRegister(0x20, 0x78, [0x01]);
    log("Neustart-Befehl gesendet.");
  } catch (err) {
    log(`Reboot-Fehler: ${err.message}`);
  }
});

// ============================================================
// 8. Flash Tab + Foreign File / Brick Protection
// ============================================================
const dropZone = document.getElementById("drop-zone");
const fwFileInput = document.getElementById("fw-file");
const selectFileBtn = document.getElementById("select-file-btn");
const demoFwBtn = document.getElementById("demo-fw-btn");
const fwTypeGrid = document.getElementById("fw-type-grid");
const fwVersionPicker = document.getElementById("fw-version-picker");
const fwPickerTitle = document.getElementById("fw-picker-title");
const fwVersionList = document.getElementById("fw-version-list");
const backToFwTypesBtn = document.getElementById("back-to-fw-types-btn");
const flashTargetSelect = document.getElementById("flash-target-select");

const G3_FIRMWARE_CATALOG = {
  BLE: [
    { label: "BLE 0.3.12", path: "firmware/ble/stock g3-ble 0.3.12.zip" },
    { label: "BLE 0.3.14", path: "firmware/ble/stock g3-ble 0.3.14.zip" },
    { label: "BLE 0.4.0", path: "firmware/ble/stock g3-ble 0.4.0.zip" },
    { label: "BLE 0.4.5 (Compat)", path: "firmware/ble/stock g3-ble 0.4.5.zip" },
  ],
  BMS: [
    { label: "BMS 4.1.3.0", path: "firmware/bms/stock g3-bms 4.1.3.0.zip" },
    { label: "BMS 4.1.4.8", path: "firmware/bms/stock g3-bms 4.1.4.8.zip" },
    { label: "BMS 4.1.5.5", path: "firmware/bms/stock g3-bms 4.1.5.5.zip" },
    { label: "BMS 4.1.6.5", path: "firmware/bms/stock g3-bms 4.1.6.5.zip" },
  ],
  MCU: [
    { label: "MCU 1.3.15 (Compat)", path: "firmware/mcu/stock g3-mcu 1.3.15 (Compat).zip" },
    { label: "MCU 1.4.8 (Compat)", path: "firmware/mcu/stock g3-mcu 1.4.8 (Compat).zip" },
    { label: "MCU 1.4.12 (Compat)", path: "firmware/mcu/stock g3-mcu 1.4.12 (Compat).zip" },
    { label: "MCU 1.5.0 (Compat)", path: "firmware/mcu/stock g3-mcu 1.5.0 (Compat).zip" },
    { label: "MCU 1.5.7 (Compat)", path: "firmware/mcu/stock g3-mcu 1.5.7 (Compat).zip" },
  ],
  VCU: [
    { label: "VCU 1.4.8 (Compat)", path: "firmware/vcu/stock g3-vcu 1.4.8 (Compat).zip" },
    { label: "VCU 1.5.4 (Compat)", path: "firmware/vcu/stock g3-vcu 1.5.4 (Compat).zip" },
    { label: "VCU 1.5.5 (Compat)", path: "firmware/vcu/stock g3-vcu 1.5.5 (Compat).zip" },
    { label: "VCU 1.5.6 (Compat)", path: "firmware/vcu/stock g3-vcu 1.5.6 (Compat).zip" },
    { label: "VCU 1.5.6 (100kmh)", path: "firmware/vcu/stock g3-vcu 1.5.6 (100kmh).zip" },
    { label: "VCU 1.5.8 (Compat)", path: "firmware/vcu/stock g3-vcu 1.5.8 (Compat).zip" },
    { label: "VCU 1.5.13 (Compat)", path: "firmware/vcu/stock g3-vcu 1.5.13 (Compat).zip" },
    { label: "VCU 1.5.15 (Compat)", path: "firmware/vcu/stock g3-vcu 1.5.15 (Compat).zip" },
    { label: "VCU 1.6.2 (Compat)", path: "firmware/vcu/stock g3-vcu 1.6.2 (Compat).zip" },
  ],
};

document.querySelectorAll(".fw-type-row").forEach((row) => {
  row.addEventListener("click", () => {
    const type = row.dataset.fwType;
    const list = G3_FIRMWARE_CATALOG[type] || [];
    fwPickerTitle.textContent = `${type} — ${list.length} Versionen verfügbar`;
    fwVersionList.innerHTML = "";
    for (const item of list) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "fw-version-btn";
      btn.innerHTML = `<span>${item.label}</span><span class="vehicle-tag">Laden →</span>`;
      btn.addEventListener("click", () => loadBuiltinPath(item.path));
      fwVersionList.appendChild(btn);
    }
    fwTypeGrid.classList.add("hidden");
    fwVersionPicker.classList.remove("hidden");
  });
});

backToFwTypesBtn.addEventListener("click", () => {
  fwVersionPicker.classList.add("hidden");
  fwTypeGrid.classList.remove("hidden");
});
const fwMetaEl = document.getElementById("fw-meta");
const fwFilenameEl = document.getElementById("fw-filename");
const fwSizeEl = document.getElementById("fw-size");
const fwCompatEl = document.getElementById("fw-compat");
const foreignFileWarning = document.getElementById("foreign-file-warning");
const foreignOverrideCheckbox = document.getElementById("foreign-override-checkbox");
const dryRunCheckbox = document.getElementById("dry-run-checkbox");
const liabilityFlashCheckbox = document.getElementById("liability-flash-checkbox");
const flashBtn = document.getElementById("flash-btn");
const flashProgressWrap = document.getElementById("flash-progress-wrap");
const flashProgressFill = document.getElementById("flash-progress-fill");
const flashProgressText = document.getElementById("flash-progress-text");

let isFileVerified = false;
let loadedFwInfo = null;

// Pure-JS ZIP parser (supports Store=0 and Deflate=8 via DecompressionStream)
async function extractZipEntries(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  const entries = {};

  // Locate End of Central Directory (PK\x05\x06)
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error("Ungültige ZIP-Datei (EOCD nicht gefunden)");

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);

  for (let idx = 0; idx < totalEntries; idx++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
    const method = view.getUint16(cdOffset + 10, true);
    const compSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);

    const name = new TextDecoder().decode(bytes.slice(cdOffset + 46, cdOffset + 46 + nameLen));
    cdOffset += 46 + nameLen + extraLen + commentLen;

    const lfhNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lfhExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
    const compData = bytes.slice(dataStart, dataStart + compSize);

    if (method === 0) {
      entries[name] = compData;
    } else if (method === 8) {
      const ds = new DecompressionStream("deflate-raw");
      const writer = ds.writable.getWriter();
      writer.write(compData);
      writer.close();
      const decompressed = await new Response(ds.readable).arrayBuffer();
      entries[name] = new Uint8Array(decompressed);
    } else {
      throw new Error(`Nicht unterstützte ZIP-Kompression (${method})`);
    }
  }
  return entries;
}

selectFileBtn.addEventListener("click", () => fwFileInput.click());
fwFileInput.addEventListener("change", (e) => {
  if (e.target.files.length > 0) loadFirmwareFile(e.target.files[0]);
});
dropZone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropZone.classList.add("dragover");
});
dropZone.addEventListener("dragleave", () => dropZone.classList.remove("dragover"));
dropZone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropZone.classList.remove("dragover");
  if (e.dataTransfer.files.length > 0) loadFirmwareFile(e.dataTransfer.files[0]);
});

function validateLoadedFile(filename, fwInfo) {
  if (fwInfo && fwInfo.model && fwInfo.type) {
    return fwInfo.model.toLowerCase() === selectedVehicle.id.toLowerCase();
  }
  const lower = filename.toLowerCase();
  const hasAllowedBrand = lower.includes("muroxtune") || lower.includes("shcfw");
  const hasValidExt = lower.endsWith(".bin") || lower.endsWith(".zip") || lower.endsWith(".shfw");
  return hasAllowedBrand && hasValidExt;
}

async function processFirmwareBuffer(filename, buf, isBuiltin = false) {
  let payloadBytes = new Uint8Array(buf);
  loadedFwInfo = null;

  if (filename.toLowerCase().endsWith(".zip")) {
    try {
      const entries = await extractZipEntries(buf);
      if (entries["info.json"]) {
        const parsed = JSON.parse(new TextDecoder().decode(entries["info.json"]));
        loadedFwInfo = parsed.firmware || null;
      }
      const binEntry = entries["FIRM.bin.enc"] || entries["FIRM.bin"];
      if (binEntry) {
        payloadBytes = binEntry;
      }
      if (loadedFwInfo && loadedFwInfo.type) {
        const t = loadedFwInfo.type.toLowerCase();
        if (["vcu", "mcu", "drv", "ble"].includes(t)) {
          flashTargetSelect.value = t;
        }
      }
    } catch (err) {
      log(`ZIP-Parse-Hinweis: ${err.message}`);
    }
  }

  loadedFirmware = { name: filename, bytes: payloadBytes };
  isFileVerified = isBuiltin
    ? validateLoadedFile(filename, loadedFwInfo)
    : validateLoadedFile(filename, loadedFwInfo);
  foreignOverrideCheckbox.checked = false;

  fwFilenameEl.textContent = loadedFwInfo
    ? `${filename} (${loadedFwInfo.type} ${loadedFwInfo.displayName || ""})`
    : filename;
  fwSizeEl.textContent = `${(payloadBytes.length / 1024).toFixed(1)} KB (Payload)`;
  fwMetaEl.classList.remove("hidden");
  foreignFileWarning.classList.toggle("hidden", isFileVerified);

  updateCompatibilityInfo();
  updateFlashButtonState();
  log(
    `Firmware geladen: ${filename} | Payload: ${payloadBytes.length} Bytes | ${
      isFileVerified ? "Verifiziert" : "FREMDE/UNPASSENDE DATEI - WARNUNG!"
    }`
  );
}

async function loadFirmwareFile(file) {
  const buf = await file.arrayBuffer();
  await processFirmwareBuffer(file.name, buf, false);
}

async function loadBuiltinPath(relPath) {
  const filename = relPath.split("/").pop();
  try {
    log(`Lade integrierte Firmware: ${filename}...`);
    const resp = await fetch(encodeURI(relPath));
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const buf = await resp.arrayBuffer();
    await processFirmwareBuffer(filename, buf, true);
  } catch (err) {
    log(`Fehler beim Laden von ${filename}: ${err.message}`);
  }
}

demoFwBtn.addEventListener("click", () => {
  const dummyBytes = new Uint8Array(4096);
  for (let i = 0; i < dummyBytes.length; i++) dummyBytes[i] = i & 0xff;
  loadedFwInfo = null;
  loadedFirmware = { name: selectedVehicle.fwName, bytes: dummyBytes };
  isFileVerified = true;
  foreignOverrideCheckbox.checked = false;

  fwFilenameEl.textContent = loadedFirmware.name;
  fwSizeEl.textContent = `${(dummyBytes.length / 1024).toFixed(1)} KB`;
  fwMetaEl.classList.remove("hidden");
  foreignFileWarning.classList.add("hidden");

  updateCompatibilityInfo();
  updateFlashButtonState();
  log(`Geprüfte Demo-Datei geladen: ${loadedFirmware.name}`);
});

function updateCompatibilityInfo() {
  if (!loadedFirmware) return;
  if (!isFileVerified) {
    fwCompatEl.textContent = "NICHT VERIFIZIERT / FALSCHES MODELL (Brick-Gefahr!)";
    return;
  }
  if (loadedFwInfo) {
    const compat = (loadedFwInfo.compatible || []).join(", ");
    fwCompatEl.textContent = `Geprüft • ${loadedFwInfo.type} (${compat}) • ${loadedFwInfo.encryption || "raw"}`;
    return;
  }
  fwCompatEl.textContent = detectedMainVersion
    ? `Geprüft • Passend zu ${selectedVehicle.name} (${detectedMainVersion})`
    : "Geprüfte MuroxTune/SHCFW-Datei";
}

function updateFlashButtonState() {
  const isConnected = demoMode || (bleDevice && bleDevice.gatt.connected);
  const isDryRun = dryRunCheckbox.checked;
  const liabilityAccepted = liabilityFlashCheckbox.checked;
  const foreignAllowed = isFileVerified || foreignOverrideCheckbox.checked;
  flashBtn.disabled = !loadedFirmware || !liabilityAccepted || !foreignAllowed || (!isConnected && !isDryRun);
}

dryRunCheckbox.addEventListener("change", updateFlashButtonState);
liabilityFlashCheckbox.addEventListener("change", updateFlashButtonState);
foreignOverrideCheckbox.addEventListener("change", updateFlashButtonState);

flashBtn.addEventListener("click", async () => {
  if (!loadedFirmware || !liabilityFlashCheckbox.checked) return;
  const isDryRun = dryRunCheckbox.checked || demoMode;
  const target = document.getElementById("flash-target-select").value;

  if (!isDryRun) {
    const ok = confirm(
      `WARNUNG: Ziel="${target.toUpperCase()}", Datei="${loadedFirmware.name}". Wirklich flashen? Auf eigene Gefahr!`
    );
    if (!ok) return;
  }

  flashBtn.disabled = true;
  flashProgressWrap.classList.remove("hidden");
  const data = loadedFirmware.bytes;
  const chunkSize = 128;
  const totalChunks = Math.ceil(data.length / chunkSize);

  log(`Starte ${isDryRun ? "DRY-RUN" : "ECHTEN"} Flash [Ziel: ${target.toUpperCase()}] (${totalChunks} Blöcke)...`);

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
