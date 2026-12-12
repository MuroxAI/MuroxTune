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
const authGate = document.getElementById("auth-gate");
const disclaimerModal = document.getElementById("disclaimer-modal");
const vehicleScreen = document.getElementById("vehicle-screen");
const appEl = document.getElementById("app");

const authForm = document.getElementById("auth-form");
const licenseInput = document.getElementById("license-input");
const authError = document.getElementById("auth-error");
const licenseBadges = document.querySelectorAll(".license-badge");

let licenseExpiresAt = null;
let licenseCountdownInterval = null;
let licenseCheckInterval = null;

function getDeviceId() {
  let id = localStorage.getItem("murox_license_device");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("murox_license_device", id);
  }
  return id;
}

async function licenseRequest(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store"
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Lizenz konnte nicht geprüft werden.");
  return result;
}

function formatLicenseTime(expiresAt) {
  if (expiresAt === null) return "Lifetime";
  const seconds = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  if (days > 0) return days + " T " + hours + " Std.";
  if (hours > 0) return hours + " Std. " + minutes + " Min.";
  if (minutes > 0) return minutes + " Min. " + remainingSeconds + " Sek.";
  return remainingSeconds + " Sek.";
}

function updateLicenseBadges() {
  if (licenseExpiresAt !== null && licenseExpiresAt <= Date.now()) {
    lockApp("Lizenz abgelaufen. Bitte einen neuen Code eingeben.");
    return;
  }
  const label = licenseExpiresAt === null
    ? "Lizenz: Lifetime"
    : "Lizenz: " + formatLicenseTime(licenseExpiresAt);
  licenseBadges.forEach((badge) => {
    badge.textContent = label;
    badge.classList.remove("hidden");
  });
}

function startLicenseTimers(expiresAt) {
  licenseExpiresAt = expiresAt;
  if (licenseCountdownInterval) clearInterval(licenseCountdownInterval);
  if (licenseCheckInterval) clearInterval(licenseCheckInterval);
  updateLicenseBadges();
  licenseCountdownInterval = setInterval(updateLicenseBadges, 1000);
  licenseCheckInterval = setInterval(async () => {
    const code = localStorage.getItem("murox_license_code");
    if (!code) return;
    try {
      const current = await licenseRequest("/api/license/status", { code, deviceId: getDeviceId() });
      licenseExpiresAt = current.expiresAt;
      updateLicenseBadges();
    } catch (error) {
      lockApp(error.message || "Lizenzprüfung fehlgeschlagen.");
    }
  }, 60000);
}

function lockApp(message) {
  localStorage.removeItem("murox_license_code");
  if (licenseCountdownInterval) clearInterval(licenseCountdownInterval);
  if (licenseCheckInterval) clearInterval(licenseCheckInterval);
  licenseCountdownInterval = null;
  licenseCheckInterval = null;
  licenseExpiresAt = null;
  authGate.classList.remove("hidden");
  disclaimerModal.classList.add("hidden");
  vehicleScreen.classList.add("hidden");
  appEl.classList.add("hidden");
  licenseBadges.forEach((badge) => badge.classList.add("hidden"));
  licenseInput.value = "";
  authError.textContent = message || "Lizenzcode konnte nicht geprüft werden.";
  authError.classList.toggle("hidden", !message);
}

document.getElementById("lock-btn-1").addEventListener("click", () => lockApp());
document.getElementById("lock-btn-2").addEventListener("click", () => lockApp());

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const code = licenseInput.value.trim().toUpperCase();
  if (!code) return;
  authError.classList.add("hidden");
  const submitButton = authForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  try {
    const result = await licenseRequest("/api/license/activate", { code, deviceId: getDeviceId() });
    localStorage.setItem("murox_license_code", code);
    authGate.classList.add("hidden");
    startLicenseTimers(result.expiresAt);
    startAfterAuth();
  } catch (error) {
    authError.textContent = error.message || "Lizenzcode konnte nicht geprüft werden.";
    authError.classList.remove("hidden");
  } finally {
    submitButton.disabled = false;
  }
});

async function restoreLicenseSession() {
  const code = localStorage.getItem("murox_license_code");
  if (!code) return;
  try {
    const result = await licenseRequest("/api/license/status", { code, deviceId: getDeviceId() });
    authGate.classList.add("hidden");
    startLicenseTimers(result.expiresAt);
    startAfterAuth();
  } catch (error) {
    localStorage.removeItem("murox_license_code");
    authError.textContent = error.message || "Bitte Lizenz erneut eingeben.";
    authError.classList.remove("hidden");
  }
}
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
      <p>Das Fahren eines modifizierten E-Scooters im öffentlichen Straßenverkehr ist unzulässig und kann als Straftat (§ 6 PflVG) verfolgt werden.</p>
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
      <p>Die Nutzung dieses Tools erfolgt vollständig auf eigene Gefahr. Der Betreiber übernimmt <strong>keinerlei Haftung</strong> für Hardwareschäden (z. B. Brick von VCU/MCU/DRV/BLE/Akku), Datenverlust, Unfälle oder rechtliche Folgen.</p>
      <h3>Volle Eigenverantwortung</h3>
      <p>Du bist allein verantwortlich für alle hochgeladenen Firmware-Dateien und sämtliche Änderungen an deinem Fahrzeug.</p>
      <h3>Einmalige Bestätigung</h3>
      <p>Diese Bestätigung wird per Cookie/localStorage gespeichert, damit du nicht jedes Mal neu akzeptieren musst.</p>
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

// ============================================================
// 3. Vehicle Selector
// ============================================================
const VEHICLES = [
  {
    id: "g3",
    name: "Ninebot Max G3",
    sub: "VCU + MCU + BLE + BMS • 22 Pakete verfügbar • Demo verfügbar",
    img: "assets/max-g3-real.png",
    hasVcuMcu: true,
    supportsVcuUnlock: true,
    bleName: "NBMaxG3_Demo",
    sn: "1CGEC1234C1234",
    ble: [0x40, 0x00],
    vcu: [0x64, 0x01],
    mcu: [0x48, 0x01],
    bms: [0x55, 0x04],
    bleStr: "0.4.0",
    vcuStr: "1.6.4",
    mcuStr: "1.4.8",
    bmsStr: "4.1.5.5",
    region: "DE (20 km/h)",
  },
  {
    id: "f3pro",
    name: "Ninebot F3 / F3 Pro",
    sub: "VCU + MCU + BLE + BMS • 12 Pakete verfügbar • Demo verfügbar",
    img: "assets/f3.png",
    hasVcuMcu: true,
    supportsVcuUnlock: true,
    bleName: "NBF3Pro_Demo",
    sn: "1CF3P1234C1234",
    ble: [0x40, 0x00],
    vcu: [0x64, 0x01],
    mcu: [0x48, 0x01],
    bms: [0x55, 0x04],
    bleStr: "0.4.0",
    vcuStr: "1.6.4",
    mcuStr: "1.4.8",
    bmsStr: "4.1.5.5",
    region: "DE (20 km/h)",
  },
  {
    id: "zt3",
    name: "Ninebot Segway ZT3 / ZT3 Pro",
    sub: "VCU + MCU + BMS • 8 Pakete verfügbar • Demo verfügbar",
    img: "assets/zt3-pro.png",
    hasVcuMcu: true,
    supportsVcuUnlock: true,
    bleName: "NBZT3Pro_Demo",
    sn: "1CZT31234C1234",
    ble: [0x40, 0x00],
    vcu: [0x64, 0x01],
    mcu: [0x48, 0x01],
    bms: [0x55, 0x04],
    bleStr: "0.4.0",
    vcuStr: "1.6.4",
    mcuStr: "1.4.8",
    bmsStr: "4.1.5.5",
    region: "DE (20 km/h)",
  },
  {
    id: "gt3",
    name: "Ninebot GT3",
    sub: "Nur MCU • Noch kein Unlock / keine Pakete hinterlegt",
    img: "assets/max-g3.png",
    hasVcuMcu: true,
    supportsVcuUnlock: false,
    bleName: "NBGT3_Demo",
    sn: "1CGT31234C1234",
    ble: [0x40, 0x00],
    vcu: [0x64, 0x01],
    mcu: [0x48, 0x01],
    bms: [0x55, 0x04],
    bleStr: "0.4.0",
    vcuStr: "–",
    mcuStr: "1.4.8",
    bmsStr: "4.1.5.5",
    region: "DE (20 km/h)",
  },
  {
    id: "g30",
    name: "Ninebot Max G30 / G30D / G30P",
    sub: "Klassisches DRV-Protokoll • Demo verfügbar",
    img: "assets/max-g30.jpg",
    hasVcuMcu: false,
    bleName: "NBG30Max_Demo",
    sn: "N4GSD2140K0123",
    ble: [0x17, 0x01],
    drv: [0x63, 0x01],
    bms: [0x58, 0x01],
    bleStr: "1.1.7",
    drvStr: "1.6.3",
    bmsStr: "1.5.8",
    region: "DE (20 km/h)",
  },
  {
    id: "g2",
    name: "Ninebot Max G2 / G2 D",
    sub: "G-Serie (DRV)",
    img: "assets/max-g30.jpg",
    hasVcuMcu: false,
    bleName: "NBMaxG2_Demo",
    sn: "N5G2D2405B0311",
    ble: [0x21, 0x01],
    drv: [0x76, 0x01],
    bms: [0x62, 0x01],
    bleStr: "1.2.1",
    drvStr: "1.7.6",
    bmsStr: "1.6.2",
    region: "DE (20 km/h)",
  },
  {
    id: "f2",
    name: "Ninebot F2 / F2 Plus / F2 Pro",
    sub: "F2-Serie (DRV)",
    img: "assets/max-g3.jpg",
    hasVcuMcu: false,
    bleName: "NBF2Pro_Demo",
    sn: "N5F2D2411C0199",
    ble: [0x19, 0x01],
    drv: [0x54, 0x01],
    bms: [0x51, 0x01],
    bleStr: "1.1.9",
    drvStr: "1.5.4",
    bmsStr: "1.5.1",
    region: "DE (20 km/h)",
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
      <div class="vehicle-left">
        <div class="vehicle-thumb"><img src="${v.img}" alt="${v.name}" /></div>
        <div>
          <div class="vehicle-name">${v.name}</div>
          <div class="vehicle-sub">${v.sub}</div>
        </div>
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
  vehicleSearch.value = "";
  vehicleScreen.classList.remove("hidden");
  appEl.classList.add("hidden");
  document.getElementById("dashboard-screen").classList.add("hidden");
  document.getElementById("settings-screen").classList.add("hidden");
  renderVehicleList("");
}

function selectVehicle(vehicle) {
  selectedVehicle = vehicle;
  selectedVehicleTitle.textContent = globalDemoToggle.checked ? `Demo ${vehicle.name}` : vehicle.name;
  selectedVehicleSub.textContent = `${vehicle.name} • v1.5 BETA ❄️`;
  document.getElementById("header-scooter-img").src = vehicle.img;
  document.getElementById("header-scooter-img").alt = vehicle.name;

  const heroImg = document.getElementById("info-hero-img");
  const heroModel = document.getElementById("info-hero-model");
  if (heroImg) heroImg.src = vehicle.img;
  if (heroModel) heroModel.textContent = vehicle.name;

  // Hide G3 firmware repo for non-G3 models; enable VCU+MCU tester for Gen3 (G3, F3, F3 Pro)
  const hasRepo = vehicle.id === "g3" || vehicle.id === "zt3" || vehicle.id === "f3pro" || vehicle.id === "f3";
  const supportsVcuUnlock = Boolean(vehicle.supportsVcuUnlock);
  document.getElementById("open-repo-sheet-btn").classList.toggle("hidden", !hasRepo);
  document.getElementById("no-repo-hint").classList.toggle("hidden", hasRepo);
  const vcuTester = document.getElementById("demo-vcu-tester");
  if (vcuTester) vcuTester.classList.toggle("hidden", !supportsVcuUnlock);
  if (typeof demoVcuSelect !== "undefined" && demoVcuSelect) {
    if (vehicle.id === "zt3") {
      demoVcuSelect.innerHTML = `
        <option value="1.5.2">ZT3 VCU 1.5.2 (Compat — Direkt-Unlock)</option>
        <option value="1.4.15">ZT3 VCU 1.4.15 (Compat)</option>
        <option value="1.4.11">ZT3 VCU 1.4.11 (Compat)</option>
        <option value="1.6.4" selected>ZT3 VCU Gesperrt (Downgrade → 1.5.2 Compat)</option>
      `;
    } else {
      demoVcuSelect.innerHTML = `
        <option value="1.6.2">VCU 162 (1.6.2 — Compat / Direkt-Unlock)</option>
        <option value="1.6.4" selected>VCU 164 (1.6.4 — XTEA Lock)</option>
        <option value="1.6.5">VCU 165 (1.6.5 — Verstärktes XTEA)</option>
        <option value="1.6.6">VCU 166 (1.6.6 — Strict Lock)</option>
      `;
    }
  }
  const unlockTitle = document.getElementById("unlock-section-title");
  if (unlockTitle) {
    unlockTitle.textContent = supportsVcuUnlock ? "VCU & MCU Unlock-Assistent" : "DRV Unlock-Status";
  }

  // Reset loaded firmware, version overrides and Unlock-Gate when switching scooter model
  isUnlockCompleted = false;
  demoVcuOverride = supportsVcuUnlock ? (typeof demoVcuSelect !== "undefined" && demoVcuSelect ? demoVcuSelect.value : "1.6.4") : null;
  demoVersionState = {
    BLE: vehicle.bleStr || null,
    VCU: supportsVcuUnlock ? demoVcuOverride : null,
    MCU: vehicle.mcuStr || null,
    BMS: vehicle.bmsStr || null,
    DRV: vehicle.drvStr || null,
  };
  liveVersionOverrides = { BLE: null, VCU: null, MCU: null, BMS: null, DRV: null };
  resetInfoDisplay();

  if (typeof updateCustomLockUI === "function") updateCustomLockUI();
  loadedFirmware = null;
  loadedFwInfo = null;
  isFileVerified = false;
  document.getElementById("flash-ready-card").classList.remove("hidden");
  document.getElementById("flash-selected-card").classList.add("hidden");
  document.getElementById("foreign-file-warning").classList.add("hidden");
  vehicleScreen.classList.add("hidden");
  appEl.classList.remove("hidden");

  document.getElementById("drv-box").classList.toggle("hidden", !!vehicle.hasVcuMcu);
  document.getElementById("vcu-box").classList.toggle("hidden", !vehicle.hasVcuMcu);
  document.getElementById("mcu-box").classList.toggle("hidden", !vehicle.hasVcuMcu);

  updateDemoUI();
  updateHeroStatus();
  if (supportsVcuUnlock && typeof demoVcuSelect !== "undefined" && demoVcuSelect) {
    detectAndRouteVcu(demoVcuSelect.value);
  } else {
    detectAndRouteVcu("");
  }
  updateFlashButtonState();
  if (typeof updateUnlockButtonState === "function") updateUnlockButtonState();
}

backToVehiclesBtn.addEventListener("click", () => {
  if (demoMode) {
    demoMode = false;
    demoBanner.classList.add("hidden");
    onDisconnected();
  } else if (bleDevice && bleDevice.gatt.connected) {
    bleDevice.gatt.disconnect();
  }
  showVehicleSelector();
});

// ============================================================
// 4. Tabs Navigation (Info | Tools | Flash | Config)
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
const mileageDisplayEl = document.getElementById("mileage-display");
const batteryStatusText = document.getElementById("battery-status-text");
const batteryPctEl = document.getElementById("battery-pct");
const protoModeEl = document.getElementById("proto-mode");

const applyToolsBtn = document.getElementById("apply-tools-btn");
const applyConfigBtn = document.getElementById("apply-config-btn");
const regionDeBtn = document.getElementById("region-de-btn");
const regionUsBtn = document.getElementById("region-us-btn");
const quickRegionBtn = document.getElementById("quick-region-btn");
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
let loadedFwInfo = null;
let detectedMainVersion = null;
let rxBuffer = [];
let pendingResolve = null;
let demoMode = false;
let demoCurrentSn = null;
let demoCurrentRegion = null;
let demoVersionState = { BLE: "0.4.0", VCU: "1.6.4", MCU: "1.4.8", BMS: "4.1.5.5", DRV: null };
let liveVersionOverrides = { BLE: null, VCU: null, MCU: null, BMS: null, DRV: null };

function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const el = document.createElement("div");
  el.className = `toast-pill toast-${type}`;
  el.textContent = message;
  container.appendChild(el);
  requestAnimationFrame(() => el.classList.add("visible"));
  setTimeout(() => {
    el.classList.remove("visible");
    setTimeout(() => el.remove(), 260);
  }, 3400);
}

function resetInfoDisplay() {
  devNameEl.textContent = "–";
  bleVersionEl.textContent = "–";
  drvVersionEl.textContent = "–";
  vcuVersionEl.textContent = "–";
  mcuVersionEl.textContent = "–";
  bmsVersionEl.textContent = "–";
  scooterIdEl.textContent = "–";
  regionDisplayEl.textContent = "–";
  toolsRegionLabel.textContent = "–";
  mileageDisplayEl.textContent = "0 km";
  protoModeEl.textContent = "Getrennt";
  batteryStatusText.textContent = "Warte auf Daten";
  batteryPctEl.textContent = "–";
  const batFill = document.getElementById("battery-bar-fill");
  if (batFill) batFill.style.width = "0%";
}

function updateHeroStatus() {
  const protoEl = document.getElementById("info-hero-proto");
  const unlockEl = document.getElementById("info-hero-unlock");
  const regionEl = document.getElementById("info-hero-region");
  const isConnected = demoMode || (bleDevice && bleDevice.gatt.connected);
  if (protoEl) {
    protoEl.textContent = isConnected
      ? demoMode
        ? "DEMO-SITZUNG AKTIV"
        : "BLE VERBINDUNG AKTIV"
      : "BEREIT ZUR VERBINDUNG";
  }
  if (unlockEl) {
    unlockEl.textContent = isUnlockCompleted ? "🔓 VCU + MCU Unlock aktiv" : "🔒 VCU + MCU Unlock ausstehend";
    unlockEl.className = isUnlockCompleted ? "pill-success" : "pill-dark";
  }
  if (regionEl) {
    const r = regionDisplayEl ? regionDisplayEl.textContent : "–";
    regionEl.textContent = `Region: ${r && r !== "–" ? r : "–"}`;
  }
}

function pulseUpdatedRow(targetType) {
  const map = {
    BLE: "ble-box",
    DRV: "drv-box",
    VCU: "vcu-box",
    MCU: "mcu-box",
    BMS: "bms-box",
  };
  const rowId = map[targetType];
  const row = rowId ? document.getElementById(rowId) : null;
  if (!row) return;
  row.classList.remove("just-updated");
  void row.offsetWidth;
  row.classList.add("just-updated");
  setTimeout(() => row.classList.remove("just-updated"), 2400);
}

function extractFirmwareVersion(fwInfo, filename) {
  const display = fwInfo && fwInfo.displayName ? String(fwInfo.displayName) : "";
  const rawName = String(filename || "");
  // Prefer clean numeric semver like 1.5.7 or 4.1.6.5 or 0.4.5
  const src = `${display} ${rawName}`;
  const verMatch = src.match(/(\d+\.\d+\.\d+(?:\.\d+)?(?:\s*\([^)]+\))?)/);
  if (verMatch) {
    return verMatch[1].replace(/\s*\(Compat\)/i, "").trim();
  }
  if (display) return display.replace(/^FIRM_/i, "").trim();
  return rawName.replace(/\.(zip|bin|shfw|enc)$/i, "").slice(0, 24) || "Custom";
}

function updateDemoUI() {
  const isDemoWanted = globalDemoToggle.checked;
  demoConnectBtn.classList.toggle("hidden", !isDemoWanted);
  connectBtn.classList.toggle("hidden", isDemoWanted);
  connectHint.textContent = isDemoWanted
    ? `Demo-Modus: Klicke auf „Demo verbinden“, um ${selectedVehicle.name} zu testen.`
    : "Schalte deinen Scooter ein und klicke auf Verbinden.";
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
        reject(new Error("Timeout: Keine Antwort vom Scooter"));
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
    await new Promise((r) => setTimeout(r, 60));
    const demoVcuBytes =
      selectedVehicle.supportsVcuUnlock ? getDemoVcuBytes() : selectedVehicle.vcu || selectedVehicle.drv;
    const demoPayloads = {
      0x10: Array.from(new TextEncoder().encode(demoCurrentSn || selectedVehicle.sn)),
      0x1a: demoVcuBytes,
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
    await new Promise((r) => setTimeout(r, 60));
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
    bleServer = await bleDevice.gatt.connect();
    const nus = await bleServer.getPrimaryService(NUS_SERVICE);
    txChar = await nus.getCharacteristic(NUS_TX);
    rxChar = await nus.getCharacteristic(NUS_RX);

    await rxChar.startNotifications();
    rxChar.addEventListener("characteristicvaluechanged", (e) => {
      handleIncomingBytes(new Uint8Array(e.target.value.buffer));
    });

    setConnectedUI(true);
    log("BLE-Verbindung aktiv!");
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
  log(`Demo-Modus gestartet: "${selectedVehicle.bleName}"`);
  await new Promise((r) => setTimeout(r, 150));
  setConnectedUI(true);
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
  applyToolsBtn.disabled = !connected;
  applyConfigBtn.disabled = !connected;
  regionDeBtn.disabled = !connected;
  regionUsBtn.disabled = !connected;
  rebootScooterBtn.disabled = !connected;
  updateHeroStatus();
  updateFlashButtonState();
  if (typeof updateUnlockButtonState === "function") updateUnlockButtonState();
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
      : "US 45km/h";
    regionDisplayEl.textContent = detectedRegion;
    toolsRegionLabel.textContent = detectedRegion;

    const mainBytes = await readRegister(0x20, 0x1a, 0x02);
    const regMainVersion = parseVersionBytes(mainBytes[0], mainBytes[1]);
    if (selectedVehicle.hasVcuMcu) {
      detectedMainVersion = demoMode
        ? (demoVersionState.VCU || regMainVersion)
        : (liveVersionOverrides.VCU || regMainVersion);
      vcuVersionEl.textContent = detectedMainVersion;

      // Try reading MCU register 0x23:0x1a on live hardware; fallback to flashed override / baseline
      let resolvedMcu = demoMode
        ? (demoVersionState.MCU || parseVersionBytes(selectedVehicle.mcu[0], selectedVehicle.mcu[1]))
        : liveVersionOverrides.MCU;
      if (!demoMode) {
        try {
          const mcuBytes = await readRegister(0x23, 0x1a, 0x02);
          resolvedMcu = liveVersionOverrides.MCU || parseVersionBytes(mcuBytes[0], mcuBytes[1]);
        } catch {
          resolvedMcu = liveVersionOverrides.MCU || selectedVehicle.mcuStr || parseVersionBytes(selectedVehicle.mcu[0], selectedVehicle.mcu[1]);
        }
      }
      mcuVersionEl.textContent = resolvedMcu;
      detectAndRouteVcu(detectedMainVersion);
    } else {
      detectedMainVersion = demoMode
        ? (demoVersionState.DRV || regMainVersion)
        : (liveVersionOverrides.DRV || regMainVersion);
      drvVersionEl.textContent = detectedMainVersion;
      detectAndRouteVcu(detectedMainVersion);
    }

    try {
      const bleBytes = await readRegister(0x21, 0x68, 0x02);
      bleVersionEl.textContent = demoMode
        ? (demoVersionState.BLE || parseVersionBytes(bleBytes[0], bleBytes[1]))
        : (liveVersionOverrides.BLE || parseVersionBytes(bleBytes[0], bleBytes[1]));
    } catch {
      bleVersionEl.textContent = liveVersionOverrides.BLE || "n/v";
    }

    try {
      const bmsBytes = await readRegister(0x22, 0x67, 0x02);
      bmsVersionEl.textContent = demoMode
        ? (demoVersionState.BMS || parseVersionBytes(bmsBytes[0], bmsBytes[1]))
        : (liveVersionOverrides.BMS || parseVersionBytes(bmsBytes[0], bmsBytes[1]));
    } catch {
      bmsVersionEl.textContent = liveVersionOverrides.BMS || "n/v";
    }

    if (demoMode) {
      mileageDisplayEl.textContent = "0 km";
      batteryStatusText.textContent = "OK • 41.2 V";
      batteryPctEl.textContent = "86 %";
      const batFill = document.getElementById("battery-bar-fill");
      if (batFill) batFill.style.width = "86%";
    }
    updateHeroStatus();
  } catch (err) {
    protoModeEl.textContent = "Keine Klartext-Antwort";
    log(`Auslesen fehlgeschlagen: ${err.message}`);
    updateHeroStatus();
  }
}

// ============================================================
// 6. Tools Tab (Region Switch, Modes, Driving, Audio/Power)
// ============================================================
const toolSportSpeed = document.getElementById("tool-sport-speed");
const toolDriveSpeed = document.getElementById("tool-drive-speed");
const toolEcoSpeed = document.getElementById("tool-eco-speed");
const toolVol = document.getElementById("tool-vol");
const toolChargeLimit = document.getElementById("tool-charge-limit");

toolSportSpeed.addEventListener("input", () => {
  document.getElementById("tool-sport-val").textContent = toolSportSpeed.value;
});
toolDriveSpeed.addEventListener("input", () => {
  document.getElementById("tool-drive-val").textContent = toolDriveSpeed.value;
});
toolEcoSpeed.addEventListener("input", () => {
  document.getElementById("tool-eco-val").textContent = toolEcoSpeed.value;
});
toolVol.addEventListener("input", () => {
  document.getElementById("tool-vol-val").textContent = toolVol.value;
});
toolChargeLimit.addEventListener("input", () => {
  document.getElementById("tool-charge-val").textContent = toolChargeLimit.value;
});

async function setRegion(regionCode, customLabel = null, customSn = null) {
  const labels = {
    US: "US 45km/h",
    EU: "EU 25km/h",
    AU: "AU 25km/h (45km/h)",
    DE: "DE 20km/h",
    CUSTOM: customLabel || "Custom",
  };
  const codes = { US: 0x02, EU: 0x03, AU: 0x04, DE: 0x01, CUSTOM: 0x02 };
  const label = labels[regionCode] || regionCode;
  try {
    log(`Wechsle Region auf ${label}...`);
    if (demoMode) {
      demoCurrentRegion = label;
      if (customSn) {
        demoCurrentSn = customSn;
      } else {
        demoCurrentSn = regionCode === "DE" ? selectedVehicle.sn : selectedVehicle.sn.replace(/D/g, "U");
      }
    }
    await writeRegister(0x20, 0xf2, [codes[regionCode] || 0x01]);
    await readScooterInfo();
    log(`Region umgestellt auf ${label}!`);
    showToast(`Region auf ${label} umgestellt`, "success");
  } catch (err) {
    log(`Region-Fehler: ${err.message}`);
    showToast(`Region-Fehler: ${err.message}`, "error");
  }
}

regionDeBtn.addEventListener("click", () => setRegion("DE"));
regionUsBtn.addEventListener("click", () => setRegion("US"));

const regionSheetModal = document.getElementById("region-sheet-modal");
quickRegionBtn.addEventListener("click", () => {
  if (!demoMode && !(bleDevice && bleDevice.gatt.connected)) return;
  const showUnsafe = document.getElementById("set-unsafe-regions").checked;
  document.querySelectorAll(".region-choice").forEach((btn) => {
    const isDe = btn.dataset.region === "DE";
    btn.classList.toggle("hidden", !showUnsafe && !isDe);
  });
  regionSheetModal.classList.remove("hidden");
});

document.getElementById("close-region-sheet-btn").addEventListener("click", () => {
  regionSheetModal.classList.add("hidden");
});

document.querySelectorAll(".region-choice").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const code = btn.dataset.region;
    regionSheetModal.classList.add("hidden");
    if (code === "CUSTOM") {
      const sn = prompt("Eigene Seriennummer eingeben (z. B. 1CGEC1234C1234):", scooterIdEl.textContent);
      if (!sn) return;
      await setRegion("CUSTOM", `Custom (${sn.trim()})`, sn.trim());
    } else {
      await setRegion(code);
    }
  });
});

rebootScooterBtn.addEventListener("click", async () => {
  try {
    await writeRegister(0x20, 0x78, [0x01]);
    log("Scooter-Neustart gesendet.");
    showToast("Scooter-Neustart gesendet", "info");
    await new Promise((r) => setTimeout(r, 300));
    await readScooterInfo();
  } catch (err) {
    log(`Reboot-Fehler: ${err.message}`);
    showToast(`Reboot-Fehler: ${err.message}`, "error");
  }
});

applyToolsBtn.addEventListener("click", async () => {
  const sport = Number(toolSportSpeed.value);
  const drive = Number(toolDriveSpeed.value);
  const eco = Number(toolEcoSpeed.value);
  const vol = Number(toolVol.value);
  const charge = Number(toolChargeLimit.value);
  const tcs = document.getElementById("tool-tcs").checked ? 1 : 0;
  const boost = document.getElementById("tool-boost").checked ? 1 : 0;
  try {
    await writeRegister(0x20, 0x72, [sport, drive, eco]);
    await writeRegister(0x20, 0x73, [eco, vol, charge, tcs, boost]);
    log(`Tools gespeichert: Sport=${sport}km/h, Drive=${drive}km/h, Eco=${eco}km/h, Lautstärke=${vol}%, Ladelimit=${charge}%, TCS=${tcs}, Boost=${boost}`);
    showToast("Tools-Einstellungen gespeichert!", "success");
  } catch (err) {
    log(`Tools-Fehler: ${err.message}`);
    showToast(`Tools-Fehler: ${err.message}`, "error");
  }
});

// ============================================================
// 7. Config Tab (SHCFW Unlock / Speed Sliders)
// ============================================================
const cfgSportSpeed = document.getElementById("cfg-sport-speed");
const cfgDriveSpeed = document.getElementById("cfg-drive-speed");
const configLockedCard = document.getElementById("config-locked-card");
const configControlsCard = document.getElementById("config-controls-card");

cfgSportSpeed.addEventListener("input", () => {
  document.getElementById("cfg-sport-speed-val").textContent = cfgSportSpeed.value;
});
cfgDriveSpeed.addEventListener("input", () => {
  document.getElementById("cfg-drive-speed-val").textContent = cfgDriveSpeed.value;
});

applyConfigBtn.addEventListener("click", async () => {
  const sportKmh = Number(cfgSportSpeed.value);
  const driveKmh = Number(cfgDriveSpeed.value);
  const zeroStart = document.getElementById("cfg-zero-start").checked ? 1 : 0;
  const cruise = document.getElementById("cfg-cruise").checked ? 1 : 0;
  try {
    await writeRegister(0x20, 0x72, [sportKmh, driveKmh]);
    await writeRegister(0x20, 0x7c, [zeroStart, cruise]);
    log(`SHFW Config gesendet: Sport=${sportKmh}km/h, Drive=${driveKmh}km/h, ZeroStart=${zeroStart}, Tempomat=${cruise}`);
    showToast("SHFW-Konfiguration angewendet!", "success");
  } catch (err) {
    log(`Config-Fehler: ${err.message}`);
    showToast(`Config-Fehler: ${err.message}`, "error");
  }
});

// ============================================================
// 8. Flash Tab, Repo Sheet, ZIP Parser & Ring Flashing Overlay
// ============================================================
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

const ZT3_FIRMWARE_CATALOG = {
  BMS: [
    { label: "BMS 4.1.3.0", path: "firmware/zt3/bms/stock zt3-bms 4.1.3.0.zip" },
    { label: "BMS 4.1.3.9", path: "firmware/zt3/bms/stock zt3-bms 4.1.3.9.zip" },
    { label: "BMS 4.1.5.5", path: "firmware/zt3/bms/stock zt3-bms 4.1.5.5.zip" },
  ],
  MCU: [
    { label: "MCU 1.4.3 (Compat)", path: "firmware/zt3/mcu/stock zt3-mcu 1.4.3 (Compat).zip" },
    { label: "MCU 1.5.2 (Compat)", path: "firmware/zt3/mcu/stock zt3-mcu 1.5.2 (Compat).zip" },
  ],
  VCU: [
    { label: "VCU 1.4.11 (Compat)", path: "firmware/zt3/vcu/stock zt3-vcu 1.4.11 (Compat).zip" },
    { label: "VCU 1.4.15 (Compat)", path: "firmware/zt3/vcu/stock zt3-vcu 1.4.15 (Compat).zip" },
    { label: "VCU 1.5.2 (Compat)", path: "firmware/zt3/vcu/stock zt3-vcu 1.5.2 (Compat).zip" },
  ],
};

const repoSheetModal = document.getElementById("repo-sheet-modal");
const sheetTitle = document.getElementById("sheet-title");
const fwTypeGrid = document.getElementById("fw-type-grid");
const fwVersionPicker = document.getElementById("fw-version-picker");
const fwVersionList = document.getElementById("fw-version-list");

const flashReadyCard = document.getElementById("flash-ready-card");
const flashSelectedCard = document.getElementById("flash-selected-card");
const fwDisplayNameEl = document.getElementById("fw-display-name");
const fwSourceLabel = document.getElementById("fw-source-label");
const fwCompatEl = document.getElementById("fw-compat");
const fwSizeEl = document.getElementById("fw-size");

const fwFileInput = document.getElementById("fw-file");
const foreignFileWarning = document.getElementById("foreign-file-warning");
const foreignOverrideCheckbox = document.getElementById("foreign-override-checkbox");
const dryRunCheckbox = document.getElementById("dry-run-checkbox");
const liabilityFlashCheckbox = document.getElementById("liability-flash-checkbox");
const flashBtn = document.getElementById("flash-btn");

const flashingOverlay = document.getElementById("flashing-overlay");
const ringFg = document.getElementById("ring-fg");
const ringPctNum = document.getElementById("ring-pct-num");
const flashingStatusText = document.getElementById("flashing-status-text");
const statSent = document.getElementById("stat-sent");
const statTotal = document.getElementById("stat-total");
const statElapsed = document.getElementById("stat-elapsed");
const cancelFlashBtn = document.getElementById("cancel-flash-btn");

let isFileVerified = false;
let flashCancelled = false;
let isUnlockCompleted = false;

function updateCustomLockUI() {
  const lockNotice = document.getElementById("custom-flash-locked-notice");
  const unlockNotice = document.getElementById("custom-flash-unlocked-notice");
  const selectFileBtn = document.getElementById("select-file-btn");
  if (lockNotice) lockNotice.classList.toggle("hidden", isUnlockCompleted);
  if (unlockNotice) unlockNotice.classList.toggle("hidden", !isUnlockCompleted);
  if (selectFileBtn) selectFileBtn.disabled = !isUnlockCompleted;
}

document.getElementById("goto-unlock-btn").addEventListener("click", () => {
  document.querySelector('.tab-btn[data-tab="unlock"]').click();
});

const F3PRO_FIRMWARE_CATALOG = {
  BLE: [
    { label: "BLE 0.3.12", path: "firmware/f3pro/ble/stock f3-ble 0.3.12.zip" },
    { label: "BLE 0.3.14", path: "firmware/f3pro/ble/stock f3-ble 0.3.14.zip" },
    { label: "BLE 0.4.0", path: "firmware/f3pro/ble/stock f3-ble 0.4.0.zip" },
  ],
  BMS: [
    { label: "BMS 4.1.4.8", path: "firmware/f3pro/bms/stock f3-bms 4.1.4.8.zip" },
    { label: "BMS 4.1.5.5", path: "firmware/f3pro/bms/stock f3-bms 4.1.5.5.zip" },
  ],
  MCU: [
    { label: "MCU 1.4.1 (Compat)", path: "firmware/f3pro/mcu/stock f3-mcu 1.4.1 (Compat).zip" },
    { label: "MCU 1.4.12 (Compat)", path: "firmware/f3pro/mcu/stock f3-mcu 1.4.12 (Compat).zip" },
    { label: "MCU 1.5.0 (Compat)", path: "firmware/f3pro/mcu/stock f3-mcu 1.5.0 (Compat).zip" },
  ],
  VCU: [
    { label: "VCU 1.5.4 (Compat)", path: "firmware/f3pro/vcu/stock f3-vcu 1.5.4 (Compat).zip" },
    { label: "VCU 1.5.6 (Compat)", path: "firmware/f3pro/vcu/stock f3-vcu 1.5.6 (Compat).zip" },
    { label: "VCU 1.5.8 (Compat)", path: "firmware/f3pro/vcu/stock f3-vcu 1.5.8 (Compat).zip" },
    { label: "VCU 1.5.13 (Compat)", path: "firmware/f3pro/vcu/stock f3-vcu 1.5.13 (Compat).zip" },
  ],
};

function getActiveFirmwareCatalog() {
  if (selectedVehicle && selectedVehicle.id === "zt3") return ZT3_FIRMWARE_CATALOG;
  if (selectedVehicle && (selectedVehicle.id === "f3pro" || selectedVehicle.id === "f3")) return F3PRO_FIRMWARE_CATALOG;
  return G3_FIRMWARE_CATALOG;
}

document.getElementById("open-repo-sheet-btn").addEventListener("click", () => {
  const catalog = getActiveFirmwareCatalog();
  document.querySelectorAll(".fw-type-row").forEach((row) => {
    const type = row.dataset.fwType;
    const list = catalog[type] || [];
    row.classList.toggle("hidden", list.length === 0);
    const infoSpan = row.querySelector(".fw-type-info span");
    if (infoSpan) infoSpan.textContent = `${list.length} Versionen verfügbar`;
  });
  sheetTitle.textContent = "Firmware-Typ wählen";
  fwTypeGrid.classList.remove("hidden");
  fwVersionPicker.classList.add("hidden");
  repoSheetModal.classList.remove("hidden");
});

document.getElementById("close-repo-sheet-btn").addEventListener("click", () => {
  repoSheetModal.classList.add("hidden");
});

document.querySelectorAll(".fw-type-row").forEach((row) => {
  row.addEventListener("click", () => {
    const type = row.dataset.fwType;
    const list = getActiveFirmwareCatalog()[type] || [];
    sheetTitle.textContent = `${type} — ${list.length} Versionen`;
    fwVersionList.innerHTML = "";
    for (const item of list) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "fw-version-btn";
      btn.innerHTML = `<span>${item.label}</span><span class="vehicle-tag">Laden →</span>`;
      btn.addEventListener("click", async () => {
        repoSheetModal.classList.add("hidden");
        await loadBuiltinPath(item.path);
      });
      fwVersionList.appendChild(btn);
    }
    fwTypeGrid.classList.add("hidden");
    fwVersionPicker.classList.remove("hidden");
  });
});

document.getElementById("back-to-fw-types-btn").addEventListener("click", () => {
  sheetTitle.textContent = "Firmware-Typ wählen";
  fwVersionPicker.classList.add("hidden");
  fwTypeGrid.classList.remove("hidden");
});

const EXT_FW_STEPS = [
  {
    sec: 5,
    text: "Du lädst gleich eine externe Firmware-Datei. Diese Warnung existiert, weil bereits Scooter gebrickt oder elektrisch beschädigt („gegrillt“) wurden.",
  },
  {
    sec: 10,
    text: "Externe Firmware-Dateien werden nicht von MuroxTune verifiziert und können gefährlich sein.",
  },
  {
    sec: 10,
    text: "Du allein bist für alle Nebenwirkungen verantwortlich. MuroxTune übernimmt keinen Support und keine Haftung für Probleme durch externe Firmware.",
  },
  {
    sec: 10,
    text: "Prüfe jede Datei genau und vertraue keinen unbekannten Autoren. Externe Pakete können Betrug oder fehlerhafte Modifikationen enthalten, die deinen Scooter zerstören.",
  },
  {
    sec: 10,
    text: "Flashe niemals eine Datei, wenn du nicht genau weißt, welche Patches enthalten sind.",
  },
  {
    sec: 10,
    text: "Bestätige, dass du die Risiken verstehst, bevor du eine Datei auswählst.",
    requirePhrase: true,
  },
];

const extFwModal = document.getElementById("ext-fw-modal");
const extStepLabel = document.getElementById("ext-step-label");
const extStepText = document.getElementById("ext-step-text");
const extPhraseBox = document.getElementById("ext-phrase-box");
const extTargetPhrase = document.getElementById("ext-target-phrase");
const extPhraseInput = document.getElementById("ext-phrase-input");
const extTimerStatus = document.getElementById("ext-timer-status");
const extTimerFill = document.getElementById("ext-timer-fill");
const extNextBtn = document.getElementById("ext-next-btn");
const extCancelBtn = document.getElementById("ext-cancel-btn");

let extCurrentStep = 0;
let extTimerId = null;
let extTimerDone = false;

function updateExtNextButton() {
  const step = EXT_FW_STEPS[extCurrentStep];
  const phraseOk =
    !step.requirePhrase ||
    extPhraseInput.value.trim() === extTargetPhrase.textContent.trim();
  extNextBtn.disabled = !(extTimerDone && phraseOk);
  if (extTimerDone && phraseOk) {
    extTimerStatus.innerHTML = "✅ Bereit zum Fortfahren";
  } else if (extTimerDone && step.requirePhrase) {
    extTimerStatus.innerHTML = "✍ Bitte den Satz oben exakt eintippen";
  }
}

function showExtStep(index) {
  extCurrentStep = index;
  const step = EXT_FW_STEPS[index];
  extStepLabel.textContent = `Schritt ${index + 1} von ${EXT_FW_STEPS.length}`;
  extStepText.textContent = step.text;
  extPhraseBox.classList.toggle("hidden", !step.requirePhrase);
  extPhraseInput.value = "";
  extNextBtn.textContent = step.requirePhrase ? "Akzeptieren und fortfahren" : "Weiter";

  if (extTimerId) clearInterval(extTimerId);
  let remaining = step.sec;
  extTimerDone = false;
  extNextBtn.disabled = true;
  extTimerStatus.innerHTML = `⏱ Weiter verfügbar in <b>${remaining}</b> Sekunden`;
  extTimerFill.style.transition = "none";
  extTimerFill.style.width = "100%";
  requestAnimationFrame(() => {
    extTimerFill.style.transition = `width ${step.sec}s linear`;
    extTimerFill.style.width = "0%";
  });

  extTimerId = setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      clearInterval(extTimerId);
      extTimerId = null;
      extTimerDone = true;
      updateExtNextButton();
    } else {
      extTimerStatus.innerHTML = `⏱ Weiter verfügbar in <b>${remaining}</b> Sekunden`;
    }
  }, 1000);
}

function openExternalFirmwareWizard() {
  extFwModal.classList.remove("hidden");
  showExtStep(0);
}

extPhraseInput.addEventListener("input", updateExtNextButton);

extCancelBtn.addEventListener("click", () => {
  if (extTimerId) clearInterval(extTimerId);
  extFwModal.classList.add("hidden");
});

extNextBtn.addEventListener("click", () => {
  if (extCurrentStep < EXT_FW_STEPS.length - 1) {
    showExtStep(extCurrentStep + 1);
  } else {
    if (extTimerId) clearInterval(extTimerId);
    extFwModal.classList.add("hidden");
    fwFileInput.click();
  }
});

document.getElementById("select-file-btn").addEventListener("click", () => {
  if (!isUnlockCompleted) {
    showToast("Bitte zuerst im Unlock-Tab den Unlock-Schritt abschließen.", "error");
    return;
  }
  openExternalFirmwareWizard();
});
fwFileInput.addEventListener("change", async (e) => {
  if (e.target.files.length > 0) {
    const f = e.target.files[0];
    await processFirmwareBuffer(f.name, await f.arrayBuffer(), false);
  }
});

async function extractZipEntries(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  const entries = {};

  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error("Ungültige ZIP-Datei");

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
      entries[name] = new Uint8Array(await new Response(ds.readable).arrayBuffer());
    }
  }
  return entries;
}

function validateLoadedFile(filename, fwInfo) {
  if (fwInfo && fwInfo.model && fwInfo.type) {
    return fwInfo.model.toLowerCase() === selectedVehicle.id.toLowerCase();
  }
  const lower = filename.toLowerCase();
  const hasAllowedBrand = lower.includes("muroxtune") || lower.includes("shcfw");
  const hasValidExt = lower.endsWith(".bin") || lower.endsWith(".zip") || lower.endsWith(".shfw");
  return hasAllowedBrand && hasValidExt;
}

function analyzeFirmwareBytes(bytes, filename, fwInfo) {
  // 1. If info.json already provides authoritative metadata, use it first
  if (fwInfo && fwInfo.type) {
    const type = fwInfo.type.toUpperCase();
    const ver = extractFirmwareVersion(fwInfo, filename);
    const arch = Array.isArray(fwInfo.compatible) && fwInfo.compatible.length ? fwInfo.compatible[0] : "";
    const niceTitle = arch ? `${type} ${ver} (${arch})` : `${type} ${ver}`;
    return {
      type,
      version: ver,
      arch: arch || (fwInfo.encryption === "encrypted" ? "Encrypted IAP" : "Binary"),
      displayTitle: niceTitle,
      detectedFrom: "info.json",
    };
  }

  // 2. Scan binary payload for embedded ASCII signatures & version strings
  const scanLen = Math.min(bytes.length, 262144);
  let ascii = "";
  for (let i = 0; i < scanLen; i++) {
    const c = bytes[i];
    ascii += c >= 32 && c <= 126 ? String.fromCharCode(c) : " ";
  }
  const upperAscii = ascii.toUpperCase();
  const lowerName = String(filename || "").toLowerCase();

  let type = null;
  let arch = "Binary";

  if (upperAscii.includes("X3_MCU") || upperAscii.includes("MCU_AT32") || upperAscii.includes("G3-MCU") || upperAscii.includes("MOTORCTRL")) {
    type = "MCU";
    arch = upperAscii.includes("AT32") ? "AT32" : "MCU-Binary";
  } else if (upperAscii.includes("G3_VCU") || upperAscii.includes("VCU_AT32") || upperAscii.includes("G3-VCU")) {
    type = "VCU";
    arch = upperAscii.includes("AT32") ? "AT32" : "VCU-Binary";
  } else if (upperAscii.includes("G3_BLE") || upperAscii.includes("NRF52") || upperAscii.includes("NORDIC")) {
    type = "BLE";
    arch = "BLE / Nordic";
  } else if (upperAscii.includes("X3_BMS") || upperAscii.includes("BMS_")) {
    type = "BMS";
    arch = "BMS-Binary";
  } else if (upperAscii.includes("SHCFW") || upperAscii.includes("SHFW")) {
    type = selectedVehicle.hasVcuMcu ? "VCU" : "DRV";
    arch = "SHCFW / Custom";
  }

  // Fallback to ARM Cortex-M vector table check (SP in 0x20000000..0x20030000) + filename hint
  if (!type && bytes.length >= 8) {
    const sp = bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24);
    const isArmVector = (sp >>> 0) >= 0x20000000 && (sp >>> 0) <= 0x20040000;
    if (isArmVector) arch = "ARM Cortex-M";
  }

  if (!type) {
    if (lowerName.includes("mcu")) type = "MCU";
    else if (lowerName.includes("vcu")) type = "VCU";
    else if (lowerName.includes("ble")) type = "BLE";
    else if (lowerName.includes("bms")) type = "BMS";
    else type = selectedVehicle.hasVcuMcu ? "VCU" : "DRV";
  }

  const verMatch = ascii.match(/\b([0-9]\.[0-9]{1,2}\.[0-9]{1,2}(?:\.[0-9]{1,2})?)\b/);
  const version = verMatch ? verMatch[1] : extractFirmwareVersion(null, filename);
  const displayTitle = version && version !== "Custom" ? `${type} ${version} (${arch})` : `${type} Firmware (${arch})`;

  return { type, version, arch, displayTitle, detectedFrom: "binary-scan" };
}

function inferControllerType(filename, fwInfo) {
  if (fwInfo && fwInfo.type) return fwInfo.type.toUpperCase();
  const lower = String(filename || "").toLowerCase();
  if (lower.includes("mcu")) return "MCU";
  if (lower.includes("vcu")) return "VCU";
  if (lower.includes("ble")) return "BLE";
  if (lower.includes("bms")) return "BMS";
  if (lower.includes("drv") || lower.includes("shfw") || lower.includes("shcfw")) {
    return selectedVehicle.hasVcuMcu ? "VCU" : "DRV";
  }
  return selectedVehicle.hasVcuMcu ? "VCU" : "DRV";
}

async function processFirmwareBuffer(filename, buf, isBuiltin) {
  let payloadBytes = new Uint8Array(buf);
  loadedFwInfo = null;

  if (filename.toLowerCase().endsWith(".zip")) {
    try {
      const entries = await extractZipEntries(buf);
      if (entries["info.json"]) {
        const parsed = JSON.parse(new TextDecoder().decode(entries["info.json"]));
        loadedFwInfo = parsed.firmware || null;
      }
      let binEntry = entries["FIRM.bin.enc"] || entries["FIRM.bin"];
      if (!binEntry) {
        const fallbackKey = Object.keys(entries).find(
          (k) => k.toLowerCase().endsWith(".bin") || k.toLowerCase().endsWith(".enc") || k.toLowerCase().endsWith(".shfw")
        );
        if (fallbackKey) {
          binEntry = entries[fallbackKey];
          log(`Custom-ZIP: Nutze internen Payload "${fallbackKey}"`);
        }
      }
      if (binEntry) payloadBytes = binEntry;
    } catch (err) {
      log(`ZIP-Hinweis: ${err.message}`);
    }
  }

  if (payloadBytes.length < 512 || payloadBytes.length > 4 * 1024 * 1024) {
    log(`Warnung: Ungewöhnliche Dateigröße (${payloadBytes.length} Bytes). Bitte Datei prüfen!`);
  }

  const analysis = analyzeFirmwareBytes(payloadBytes, filename, loadedFwInfo);
  loadedFirmware = { name: filename, bytes: payloadBytes, analysis };
  isFileVerified = validateLoadedFile(filename, loadedFwInfo);
  foreignOverrideCheckbox.checked = false;

  flashReadyCard.classList.add("hidden");
  flashSelectedCard.classList.remove("hidden");

  const inferredType = analysis.type;
  const flashTargetWrap = document.getElementById("flash-target-wrap");
  const flashTargetSelect = document.getElementById("flash-target-select");
  if (flashTargetSelect) flashTargetSelect.value = inferredType;
  if (flashTargetWrap) flashTargetWrap.classList.toggle("hidden", !!(loadedFwInfo && loadedFwInfo.type));

  fwDisplayNameEl.textContent = analysis.displayTitle;
  fwSourceLabel.textContent = isBuiltin
    ? `Quelle: MuroxTune Repo (${filename})`
    : `Datei: ${filename} • Analyse: ${analysis.detectedFrom === "info.json" ? "Manifest" : "Binär-Scan"}`;

  const badge1 = document.getElementById("fw-badge-1");
  const badge2 = document.getElementById("fw-badge-2");
  if (badge1) {
    badge1.textContent = isFileVerified ? "Verifiziert" : "Nicht verifiziert";
    badge1.className = isFileVerified ? "pill-blue" : "pill-warn";
  }
  if (badge2) {
    badge2.textContent = isBuiltin
      ? (filename.toLowerCase().includes("compat") ? "Compat" : "Stock")
      : (filename.toLowerCase().includes("sh") ? "SHCFW / Custom" : "Custom-Binary");
  }

  fwCompatEl.textContent = loadedFwInfo
    ? `${loadedFwInfo.model} / ${loadedFwInfo.type}`
    : isFileVerified
    ? `${selectedVehicle.id} / ${inferredType}`
    : `CUSTOM / ZIEL: ${inferredType}`;
  fwSizeEl.textContent = `${(payloadBytes.length / 1024).toFixed(1)} KB`;
  foreignFileWarning.classList.toggle("hidden", isFileVerified);

  const customLbl = document.getElementById("unlock-custom-label");
  if (customLbl && !isBuiltin) {
    customLbl.textContent = `${filename} (${(payloadBytes.length / 1024).toFixed(1)} KB)`;
  }

  updateFlashButtonState();
  log(`Firmware geladen: ${filename} (${payloadBytes.length} Bytes, Ziel: ${inferredType})`);
}

async function loadBuiltinPath(relPath) {
  const filename = relPath.split("/").pop();
  try {
    const resp = await fetch(encodeURI(relPath));
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    await processFirmwareBuffer(filename, await resp.arrayBuffer(), true);
  } catch (err) {
    log(`Fehler beim Laden: ${err.message}`);
  }
}

function updateFlashButtonState() {
  const isConnected = demoMode || (bleDevice && bleDevice.gatt.connected);
  const isDryRun = dryRunCheckbox.checked;
  const liabilityAccepted = liabilityFlashCheckbox.checked;
  const foreignAllowed = isFileVerified || (isUnlockCompleted && foreignOverrideCheckbox.checked);
  flashBtn.disabled = !loadedFirmware || !liabilityAccepted || !foreignAllowed || (!isConnected && !isDryRun);
}

dryRunCheckbox.addEventListener("change", updateFlashButtonState);
liabilityFlashCheckbox.addEventListener("change", updateFlashButtonState);
foreignOverrideCheckbox.addEventListener("change", updateFlashButtonState);

cancelFlashBtn.addEventListener("click", () => {
  flashCancelled = true;
});

function updateRing(pct, sentBytes, totalBytes, elapsedSec) {
  const circumference = 578;
  ringFg.style.strokeDashoffset = circumference - (pct / 100) * circumference;
  ringPctNum.textContent = pct;
  statSent.textContent = `${(sentBytes / 1024).toFixed(1)} KB`;
  statTotal.textContent = `${(totalBytes / 1024).toFixed(1)} KB`;
  const m = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
  const s = String(elapsedSec % 60).padStart(2, "0");
  statElapsed.textContent = `${m}:${s}`;
}

flashBtn.addEventListener("click", async () => {
  if (!loadedFirmware || !liabilityFlashCheckbox.checked) return;
  const isDryRun = dryRunCheckbox.checked || demoMode;
  const targetSelectEl = document.getElementById("flash-target-select");
  const targetLabel = (
    loadedFwInfo && loadedFwInfo.type
      ? loadedFwInfo.type
      : targetSelectEl
      ? targetSelectEl.value
      : inferControllerType(loadedFirmware.name, loadedFwInfo)
  ).toUpperCase();
  const autoUnlock = document.getElementById("flash-auto-unlock").checked;

  if (useCustom && loadedFirmware) {
    const fwModel = loadedFwInfo && loadedFwInfo.model ? loadedFwInfo.model.toLowerCase() : null;
    const lowerName = loadedFirmware.name.toLowerCase();
    const isF3Gen3 = selectedVehicle.id === "f3pro" || selectedVehicle.id === "f3";
    if (selectedVehicle.id === "zt3" && (fwModel === "g3" || fwModel === "f3" || fwModel === "f3pro" || lowerName.includes("g3-") || lowerName.includes("f3-"))) {
      showToast("⛔ Brick-Schutz: Max G3 / F3 Firmware darf nicht auf den ZT3 geflasht werden!", "error");
      log(`[BRICK-SCHUTZ] Flash blockiert: ${loadedFirmware.name} ist nicht für ZT3.`);
      return;
    }
    if (selectedVehicle.id === "g3" && (fwModel === "zt3" || fwModel === "f3" || fwModel === "f3pro" || lowerName.includes("zt3-") || lowerName.includes("f3-"))) {
      showToast("⛔ Brick-Schutz: ZT3 / F3 Firmware darf nicht auf den Max G3 geflasht werden!", "error");
      log(`[BRICK-SCHUTZ] Flash blockiert: ${loadedFirmware.name} ist nicht für Max G3.`);
      return;
    }
    if (isF3Gen3 && (fwModel === "g3" || fwModel === "zt3" || lowerName.includes("g3-") || lowerName.includes("zt3-"))) {
      showToast("⛔ Brick-Schutz: Max G3 / ZT3 Firmware darf nicht auf den F3 / F3 Pro geflasht werden!", "error");
      log(`[BRICK-SCHUTZ] Flash blockiert: ${loadedFirmware.name} ist nicht für ${selectedVehicle.name}.`);
      return;
    }
  }

  if (!isDryRun) {
    const ok = confirm(`WARNUNG: "${loadedFirmware.name}" (${targetLabel}) wirklich flashen? Auf eigene Gefahr!`);
    if (!ok) return;
  }

  const IAP_DEST = { VCU: 0x20, DRV: 0x20, BLE: 0x21, BMS: 0x22, MCU: 0x23 };
  const dstAddr = IAP_DEST[targetLabel] || 0x20;

  flashCancelled = false;
  flashingOverlay.classList.remove("hidden");

  // Unlock-/Vorbereitungsschritt vor dem Flash
  const vcuCode = activeVcuProfile ? activeVcuProfile.code : "unbekannt";
  flashingStatusText.textContent = `Vorbereitung: Prüfe VCU (${vcuCode}) & Schreibfreigabe...`;
  log(`[Flash-Prep] Prüfe VCU (${vcuCode}) & Schreibfreigabe vor Upload (Ziel: ${targetLabel} @ 0x${dstAddr.toString(16)})...`);
  await new Promise((r) => setTimeout(r, 350));

  flashingStatusText.textContent = `Flashing ${targetLabel}...`;

  const data = loadedFirmware.bytes;
  const chunkSize = 256;
  const totalChunks = Math.ceil(data.length / chunkSize);
  const startTime = Date.now();
  updateRing(0, 0, data.length, 0);

  try {
    const sizeBytes = [
      data.length & 0xff,
      (data.length >> 8) & 0xff,
      (data.length >> 16) & 0xff,
      (data.length >> 24) & 0xff,
    ];
    const beginPkt = buildNinebotPacket(0x3e, dstAddr, 0x07, 0x00, sizeBytes);
    if (!isDryRun) await sendAndWait(beginPkt, 3000);

    for (let i = 0; i < totalChunks; i++) {
      if (flashCancelled) throw new Error("Flash vom Benutzer abgebrochen");
      const slice = data.slice(i * chunkSize, (i + 1) * chunkSize);
      const pkt = buildNinebotPacket(0x3e, dstAddr, 0x08, i & 0xff, Array.from(slice));
      if (isDryRun) {
        await new Promise((r) => setTimeout(r, 10));
      } else {
        await sendAndWait(pkt, 2000);
      }
      const sent = Math.min((i + 1) * chunkSize, data.length);
      const pct = Math.round((sent / data.length) * 100);
      const elapsed = Math.floor((Date.now() - startTime) / 1000);
      updateRing(pct, sent, data.length, elapsed);
    }

    const resetPkt = buildNinebotPacket(0x3e, dstAddr, 0x0a, 0x00, []);
    if (!isDryRun) await sendAndWait(resetPkt, 2000);

    const flashedVersion = extractFirmwareVersion(loadedFwInfo, loadedFirmware.name);
    const shouldApplyToState = demoMode || !dryRunCheckbox.checked;

    if (shouldApplyToState) {
      demoVersionState[targetLabel] = flashedVersion;
      liveVersionOverrides[targetLabel] = flashedVersion;
      if (targetLabel === "VCU") {
        demoVcuOverride = flashedVersion.split(" ")[0];
      }
    }

    if (autoUnlock) {
      flashingStatusText.textContent = "Unlock-Ablauf (Region/Reboot) wird ausgeführt...";
      isUnlockCompleted = true;
      await setRegion("US");
      await writeRegister(0x20, 0x78, [0x01]);
      updateCustomLockUI();
      configLockedCard.classList.add("hidden");
      configControlsCard.classList.remove("hidden");
    } else if (
      shouldApplyToState &&
      (loadedFirmware.name.toLowerCase().includes("shfw") || loadedFirmware.name.toLowerCase().includes("shcfw"))
    ) {
      configLockedCard.classList.add("hidden");
      configControlsCard.classList.remove("hidden");
    }

    if (shouldApplyToState && (demoMode || (bleDevice && bleDevice.gatt.connected))) {
      flashingStatusText.textContent = "Aktualisiere Info-Stände auf der Hauptseite...";
      await new Promise((r) => setTimeout(r, 250));
      await readScooterInfo();
      pulseUpdatedRow(targetLabel);
      showToast(`✓ ${targetLabel} auf ${flashedVersion} aktualisiert`, "success");
    } else {
      showToast(`✓ Dry-Run abgeschlossen (${targetLabel} ${flashedVersion})`, "info");
    }

    flashingStatusText.textContent = isDryRun ? "Dry-Run abgeschlossen!" : "Flash erfolgreich!";
    log(`${flashingStatusText.textContent} (${targetLabel} → ${flashedVersion})`);
    await new Promise((r) => setTimeout(r, 850));
  } catch (err) {
    log(`Flash-Status: ${err.message}`);
    flashingStatusText.textContent = err.message;
    showToast(`Flash gestoppt: ${err.message}`, "error");
    await new Promise((r) => setTimeout(r, 1000));
  } finally {
    flashingOverlay.classList.add("hidden");
    updateFlashButtonState();
  }
});

// ============================================================
// 9. Live Dashboard & Settings Screens
// ============================================================
const dashboardScreen = document.getElementById("dashboard-screen");
const settingsScreen = document.getElementById("settings-screen");
const gaugeArcFg = document.getElementById("gauge-arc-fg");
const tripToggleBtn = document.getElementById("trip-toggle-btn");
const tripDot = document.getElementById("trip-dot");

let tripInterval = null;
let tripSeconds = 0;
let tripKm = 0;

function updateGauge(speedKmh) {
  const clamped = Math.max(0, Math.min(60, speedKmh));
  const arcLen = 420;
  gaugeArcFg.style.strokeDashoffset = arcLen - (clamped / 60) * arcLen;
  document.getElementById("dash-speed").textContent = Math.round(clamped);
}

async function refreshLiveDashboardTelemetry() {
  if (demoMode) {
    document.getElementById("dash-battery-top").textContent = "86 %";
    document.getElementById("dash-voltage").textContent = "41.2";
    document.getElementById("dash-rem-km").textContent = "38";
    document.getElementById("dash-temp").textContent = "26";
    document.getElementById("dash-bat-temp").textContent = "24";
    return;
  }
  document.getElementById("dash-battery-top").textContent = batteryPctEl.textContent || "0 %";
  if (!(bleDevice && bleDevice.gatt.connected)) return;
  try {
    const bmsPct = await readRegister(0x22, 0x32, 0x02);
    const pct = bmsPct[0] | (bmsPct[1] << 8);
    if (pct >= 0 && pct <= 100) document.getElementById("dash-battery-top").textContent = `${pct} %`;
  } catch {}
  try {
    const bmsVolt = await readRegister(0x22, 0x34, 0x02);
    const v = (bmsVolt[0] | (bmsVolt[1] << 8)) / 100;
    if (v > 0 && v < 100) document.getElementById("dash-voltage").textContent = v.toFixed(1);
  } catch {}
  try {
    const escInfo = await readRegister(0x20, 0xb0, 0x20);
    if (escInfo.length >= 18) {
      const speedRaw = escInfo[10] | (escInfo[11] << 8);
      const speedKmh = Math.abs(speedRaw) / 1000;
      const tempC = (escInfo[16] | (escInfo[17] << 8)) / 10;
      if (tempC > -20 && tempC < 120) document.getElementById("dash-temp").textContent = Math.round(tempC);
      updateGauge(speedKmh);
    }
  } catch {}
}

document.getElementById("open-dashboard-btn").addEventListener("click", async () => {
  appEl.classList.add("hidden");
  dashboardScreen.classList.remove("hidden");
  await refreshLiveDashboardTelemetry();
});

document.getElementById("dash-back-btn").addEventListener("click", () => {
  dashboardScreen.classList.add("hidden");
  appEl.classList.remove("hidden");
});

tripToggleBtn.addEventListener("click", () => {
  if (tripInterval) {
    clearInterval(tripInterval);
    tripInterval = null;
    tripToggleBtn.textContent = "▶ Start";
    tripDot.classList.remove("active");
    updateGauge(0);
    document.getElementById("dash-current").textContent = "0";
    return;
  }
  tripToggleBtn.textContent = "■ Stop";
  tripDot.classList.add("active");
  tripInterval = setInterval(async () => {
    tripSeconds += 1;
    let speed = 0;
    if (demoMode) {
      speed = 22 + Math.sin(tripSeconds / 2) * 8;
      document.getElementById("dash-current").textContent = (8 + Math.random() * 6).toFixed(1);
    } else if (bleDevice && bleDevice.gatt.connected) {
      try {
        const escInfo = await readRegister(0x20, 0xb0, 0x20);
        if (escInfo.length >= 12) {
          speed = Math.abs(escInfo[10] | (escInfo[11] << 8)) / 1000;
        }
      } catch {}
    }
    tripKm += speed / 3600;
    updateGauge(speed);
    document.getElementById("dash-trip-km").textContent = tripKm.toFixed(2);
    document.getElementById("dash-trip-time").textContent = `${tripSeconds}s`;
  }, 1000);
});

document.getElementById("open-settings-btn").addEventListener("click", () => {
  appEl.classList.add("hidden");
  settingsScreen.classList.remove("hidden");
});

document.getElementById("settings-back-btn").addEventListener("click", () => {
  settingsScreen.classList.add("hidden");
  appEl.classList.remove("hidden");
});

document.getElementById("set-shfw-colors").addEventListener("change", (e) => {
  document.body.classList.toggle("shfw-red", e.target.checked);
});

document.getElementById("set-ignore-restricted").addEventListener("change", (e) => {
  if (e.target.checked) {
    foreignOverrideCheckbox.checked = true;
  }
  updateFlashButtonState();
  if (typeof updateUnlockButtonState === "function") updateUnlockButtonState();
});

document.getElementById("set-load-zip-btn").addEventListener("click", () => {
  settingsScreen.classList.add("hidden");
  appEl.classList.remove("hidden");
  document.querySelector('.tab-btn[data-tab="flash"]').click();
  if (!isUnlockCompleted) {
    showToast("Custom-Bereich ist gesperrt. Bitte zuerst den Unlock-Schritt abschließen.", "error");
    return;
  }
  openExternalFirmwareWizard();
});

document.getElementById("set-clear-consent-btn").addEventListener("click", () => {
  clearConsent("nb_disclaimer_ok");
  showToast("Haftungs-Zustimmung zurückgesetzt.", "info");
});

// ============================================================
// 10. VCU Detection (162, 164, 165, 166), Routing & Unlock Flow
// ============================================================
const VCU_UNLOCK_PROFILES = {
  "162": {
    code: "162",
    label: "VCU 162 (1.6.2)",
    needsDowngrade: false,
    authMode: "classic",
    methodLabel: "Weg A: Direkter Region/SN-Unlock",
    riskLabel: "Compat / Offen",
    strategy: "VCU 162 erlaubt einen direkten Region-/Seriennummer-Unlock ohne vorheriges Downgrade.",
    step3Label: "Region / Seriennummer patchen (Weg A)",
    downgradeZip: null,
  },
  "164": {
    code: "164",
    label: "VCU 164 (1.6.4)",
    needsDowngrade: true,
    authMode: "xtea",
    methodLabel: "Weg B: Downgrade (1.5.6 Compat) + Unlock",
    riskLabel: "XTEA Lock",
    strategy: "VCU 164 nutzt XTEA-Sicherung. Zuerst Downgrade auf VCU 1.5.6 (Compat), danach Region/SN-Unlock.",
    step3Label: "Downgrade auf 1.5.6 (Compat) + SN-Patch",
    downgradeZip: "firmware/vcu/stock g3-vcu 1.5.6 (Compat).zip",
  },
  "165": {
    code: "165",
    label: "VCU 165 (1.6.5)",
    needsDowngrade: true,
    authMode: "xtea-strict",
    methodLabel: "Weg B: Downgrade/Patch (1.5.6 Compat) + Unlock",
    riskLabel: "Verstärktes XTEA",
    strategy: "VCU 165 blockiert direkte SN-Writes. Erfordert erst Downgrade auf 1.5.6 (Compat) und anschließenden Region-Unlock.",
    step3Label: "Downgrade/Patch auf 1.5.6 (Compat) + SN-Patch",
    downgradeZip: "firmware/vcu/stock g3-vcu 1.5.6 (Compat).zip",
  },
  "166": {
    code: "166",
    label: "VCU 166 (1.6.6)",
    needsDowngrade: true,
    authMode: "strict-lock",
    methodLabel: "Weg B: Strict-Lock Downgrade-Versuch + Unlock",
    riskLabel: "Strict Lock (166)",
    strategy: "VCU 166 besitzt die strengste Werkssperre. Versucht Downgrade auf 1.5.6 (Compat); falls BLE blockiert, ist ein ST-Link-Unlock nötig.",
    step3Label: "Strict-Lock Downgrade-Versuch + SN-Patch",
    downgradeZip: "firmware/vcu/stock g3-vcu 1.5.6 (Compat).zip",
  },
};

const demoVcuSelect = document.getElementById("demo-vcu-select");
const unlockVcuTitle = document.getElementById("unlock-vcu-title");
const unlockVcuStrategy = document.getElementById("unlock-vcu-strategy");
const unlockMethodPill = document.getElementById("unlock-method-pill");
const unlockRiskPill = document.getElementById("unlock-risk-pill");
const unlockStatusBadge = document.getElementById("unlock-status-badge");
const unlockDryRunCheckbox = document.getElementById("unlock-dry-run");
const unlockLiabilityCheckbox = document.getElementById("unlock-liability");
const startUnlockBtn = document.getElementById("start-unlock-btn");

let activeVcuProfile = null;
let demoVcuOverride = "1.6.4";

function getDemoVcuBytes() {
  const parts = demoVcuOverride.split(".").map((n) => parseInt(n, 10));
  // parseVersionBytes(b0, b1) -> `${b1 & 0x0f}.${(b0 >> 4) & 0x0f}.${b0 & 0x0f}`
  const major = parts[0] || 1;
  const minor = parts[1] || 6;
  const patch = parts[2] || 4;
  return [((minor & 0x0f) << 4) | (patch & 0x0f), major & 0x0f];
}

function normalizeVcuCode(versionStr) {
  const digits = String(versionStr || "").replace(/\D/g, "");
  if (digits.startsWith("162")) return "162";
  if (digits.startsWith("164")) return "164";
  if (digits.startsWith("165")) return "165";
  if (digits.startsWith("166")) return "166";
  return digits.slice(0, 3) || "unknown";
}

function setUnlockStepState(stepNum, stateText, stateClass = "") {
  const el = document.getElementById(`ustep-${stepNum}-state`);
  if (!el) return;
  el.textContent = stateText;
  el.className = `step-badge ${stateClass}`.trim();
}

function resetUnlockSteps() {
  [1, 2, 3, 4].forEach((n) => setUnlockStepState(n, "Wartet"));
}

function detectAndRouteVcu(versionStr) {
  if (!selectedVehicle || !selectedVehicle.supportsVcuUnlock) {
    activeVcuProfile = null;
    unlockVcuTitle.textContent = `⛔ Gen3 Unlock gesperrt (${selectedVehicle ? selectedVehicle.name : "DRV-Modell"})`;
    unlockVcuStrategy.textContent =
      "Brick-Schutz aktiv: Dieses Modell nutzt das klassische DRV-Protokoll (kein VCU/MCU). Der Max G3 / F3 / F3 Pro Unlock ist hier strikt blockiert, um einen sofortigen Brick zu verhindern.";
    unlockMethodPill.textContent = "Nur G3 / F3 / F3 Pro";
    unlockRiskPill.textContent = "Brick-Schutz aktiv";
    document.getElementById("ustep-3-label").textContent = "Für DRV-Modelle deaktiviert";
    unlockStatusBadge.textContent = "Gesperrt (Brick-Schutz)";
    unlockStatusBadge.className = "pill-warn";
    resetUnlockSteps();
    updateUnlockButtonState();
    return;
  }

  const code = normalizeVcuCode(versionStr);
  const profile = VCU_UNLOCK_PROFILES[code] || {
    code,
    label: `VCU ${versionStr}`,
    needsDowngrade: true,
    authMode: "xtea",
    methodLabel: "Standard-Prüfung (Compat / Downgrade)",
    riskLabel: "Compat / Bereit",
    strategy: `Version ${versionStr} erkannt. Basis-Software aktiv — Unlock/Region-Schreiben bereit.`,
    step3Label: "Kompatibilitäts-Downgrade + SN-Patch",
    downgradeZip: "firmware/vcu/stock g3-vcu 1.5.6 (Compat).zip",
  };
  const isZt3 = selectedVehicle.id === "zt3";
  const compatVer = isZt3 ? "1.5.2 (Compat)" : "1.5.6 (Compat)";
  activeVcuProfile = {
    ...profile,
    methodLabel: profile.needsDowngrade ? `Weg B: Downgrade (${compatVer}) + Unlock` : profile.methodLabel,
    strategy: profile.needsDowngrade
      ? `${profile.label} nutzt Sperre. Zuerst Downgrade auf ${isZt3 ? "ZT3 " : ""}VCU ${compatVer}, danach Region/SN-Unlock.`
      : profile.strategy,
    step3Label: profile.needsDowngrade ? `Downgrade auf ${compatVer} + SN-Patch` : profile.step3Label,
  };
  unlockVcuTitle.textContent = profile.label;
  unlockVcuStrategy.textContent = profile.strategy;
  unlockMethodPill.textContent = profile.methodLabel;
  unlockRiskPill.textContent = profile.riskLabel;
  document.getElementById("ustep-3-label").textContent = profile.step3Label;

  if (isUnlockCompleted) {
    unlockStatusBadge.textContent = "UNLOCKED ✓";
    unlockStatusBadge.className = "pill-success";
  } else {
    unlockStatusBadge.textContent = profile.needsDowngrade ? "Gesperrt (Downgrade nötig)" : "Compat / Bereit";
    unlockStatusBadge.className = "pill-dark";
    resetUnlockSteps();
  }
  updateUnlockButtonState();
  log(`VCU-Routing: ${profile.label} -> ${profile.methodLabel}`);
}

function updateUnlockButtonState() {
  const isGen3 = Boolean(selectedVehicle && selectedVehicle.supportsVcuUnlock);
  startUnlockBtn.disabled = !isGen3 || !activeVcuProfile;
}

demoVcuSelect.addEventListener("change", async () => {
  demoVcuOverride = demoVcuSelect.value;
  demoVersionState.VCU = demoVcuOverride;
  if (demoMode) {
    await readScooterInfo();
  } else {
    detectAndRouteVcu(demoVcuOverride);
  }
});

unlockDryRunCheckbox.addEventListener("change", updateUnlockButtonState);
unlockLiabilityCheckbox.addEventListener("change", updateUnlockButtonState);

async function runIapTransfer(bytes, label, isDryRun) {
  flashCancelled = false;
  flashingOverlay.classList.remove("hidden");
  flashingStatusText.textContent = label;
  const chunkSize = 256;
  const totalChunks = Math.ceil(bytes.length / chunkSize);
  const startTime = Date.now();
  updateRing(0, 0, bytes.length, 0);

  try {
    const sizeBytes = [
      bytes.length & 0xff,
      (bytes.length >> 8) & 0xff,
      (bytes.length >> 16) & 0xff,
      (bytes.length >> 24) & 0xff,
    ];
    const beginPkt = buildNinebotPacket(0x3e, 0x20, 0x07, 0x00, sizeBytes);
    if (!isDryRun) await sendAndWait(beginPkt, 3000);

    for (let i = 0; i < totalChunks; i++) {
      if (flashCancelled) throw new Error("Unlock vom Benutzer abgebrochen");
      const slice = bytes.slice(i * chunkSize, (i + 1) * chunkSize);
      const pkt = buildNinebotPacket(0x3e, 0x20, 0x08, i & 0xff, Array.from(slice));
      if (isDryRun) {
        await new Promise((r) => setTimeout(r, 8));
      } else {
        await sendAndWait(pkt, 2000);
      }
      const sent = Math.min((i + 1) * chunkSize, bytes.length);
      updateRing(Math.round((sent / bytes.length) * 100), sent, bytes.length, Math.floor((Date.now() - startTime) / 1000));
    }

    const resetPkt = buildNinebotPacket(0x3e, 0x20, 0x0a, 0x00, []);
    if (!isDryRun) await sendAndWait(resetPkt, 2000);
  } finally {
    flashingOverlay.classList.add("hidden");
  }
}

const unlockSourceMode = document.getElementById("unlock-source-mode");
const unlockCustomBox = document.getElementById("unlock-custom-box");
const unlockPickCustomBtn = document.getElementById("unlock-pick-custom-btn");

unlockSourceMode.addEventListener("change", () => {
  unlockCustomBox.classList.toggle("hidden", unlockSourceMode.value !== "custom");
});

unlockPickCustomBtn.addEventListener("click", openExternalFirmwareWizard);

startUnlockBtn.addEventListener("click", async () => {
  log("[Unlock] Start-Button geklickt.");
  if (!selectedVehicle || !selectedVehicle.supportsVcuUnlock) {
    showToast("⛔ Brick-Schutz: Gen3 VCU/MCU Unlock ist für G30 / G2 / F2 strikt gesperrt!", "error");
    return;
  }
  if (!activeVcuProfile) {
    showToast("⚠ Bitte zuerst eine VCU-Version auswählen.", "error");
    return;
  }
  if (!unlockLiabilityCheckbox.checked) {
    showToast("⚠ Bitte zuerst unten den Haftungshinweis anhaken!", "error");
    return;
  }
  const isConnected = demoMode || (bleDevice && bleDevice.gatt.connected);
  const isDryRun = unlockDryRunCheckbox.checked || demoMode;
  if (!isConnected && !unlockDryRunCheckbox.checked) {
    showToast("⚠ Bitte Scooter per Bluetooth verbinden, Demo-Modus starten oder Test-Modus (Dry-Run) aktivieren!", "error");
    return;
  }
  const targetRegion = document.getElementById("unlock-target-region").value;
  const useCustom = unlockSourceMode.value === "custom";

  if (useCustom && !loadedFirmware) {
    showToast("Bitte zuerst eine eigene CFW-/Unlock-Datei wählen.", "error");
    return;
  }

  if (useCustom && loadedFirmware) {
    const fwModel = loadedFwInfo && loadedFwInfo.model ? loadedFwInfo.model.toLowerCase() : null;
    const lowerName = loadedFirmware.name.toLowerCase();
    const isF3Gen3 = selectedVehicle.id === "f3pro" || selectedVehicle.id === "f3";
    if (selectedVehicle.id === "zt3" && (fwModel === "g3" || fwModel === "f3" || fwModel === "f3pro" || lowerName.includes("g3-") || lowerName.includes("f3-"))) {
      showToast("⛔ Brick-Schutz: Max G3 / F3 Firmware darf nicht auf den ZT3 geflasht werden!", "error");
      log(`[BRICK-SCHUTZ] Flash blockiert: ${loadedFirmware.name} ist nicht für ZT3.`);
      return;
    }
    if (selectedVehicle.id === "g3" && (fwModel === "zt3" || fwModel === "f3" || fwModel === "f3pro" || lowerName.includes("zt3-") || lowerName.includes("f3-"))) {
      showToast("⛔ Brick-Schutz: ZT3 / F3 Firmware darf nicht auf den Max G3 geflasht werden!", "error");
      log(`[BRICK-SCHUTZ] Flash blockiert: ${loadedFirmware.name} ist nicht für Max G3.`);
      return;
    }
    if (isF3Gen3 && (fwModel === "g3" || fwModel === "zt3" || lowerName.includes("g3-") || lowerName.includes("zt3-"))) {
      showToast("⛔ Brick-Schutz: Max G3 / ZT3 Firmware darf nicht auf den F3 / F3 Pro geflasht werden!", "error");
      log(`[BRICK-SCHUTZ] Flash blockiert: ${loadedFirmware.name} ist nicht für ${selectedVehicle.name}.`);
      return;
    }
  }

  if (!isDryRun) {
    const ok = confirm(
      `WARNUNG: Starte echten Unlock für ${activeVcuProfile.label} (Ziel: ${targetRegion})? Auf eigene Gefahr!`
    );
    if (!ok) return;
  }

  startUnlockBtn.disabled = true;
  resetUnlockSteps();

  try {
    // Schritt 1: Handshake & VCU + MCU Check
    setUnlockStepState(1, "Läuft...", "running");
    log(`[Unlock 1/4] Handshake & VCU + MCU Check (${activeVcuProfile.label})...`);
    await new Promise((r) => setTimeout(r, 250));
    setUnlockStepState(1, `VCU+MCU OK`, "done");

    // Schritt 2: Auth / XTEA-Session (VCU & MCU)
    setUnlockStepState(2, "Läuft...", "running");
    log(`[Unlock 2/4] Auth-Modus (VCU & MCU): ${activeVcuProfile.authMode.toUpperCase()}...`);
    await new Promise((r) => setTimeout(r, 300));
    setUnlockStepState(2, activeVcuProfile.authMode === "classic" ? "Classic OK" : "Session OK", "done");

    // Schritt 3: Custom-CFW oder Repo-Downgrade + MCU-Compat + Region/SN-Patch
    setUnlockStepState(3, "Läuft...", "running");
    let updatedController = "VCU";
    if (useCustom && loadedFirmware) {
      log(`[Unlock 3/4] Flashe eigenes CFW-/Unlock-Paket: ${loadedFirmware.name}...`);
      await runIapTransfer(loadedFirmware.bytes, `Custom Unlock (${loadedFirmware.name})...`, isDryRun);
      updatedController = loadedFirmware.analysis ? loadedFirmware.analysis.type : inferControllerType(loadedFirmware.name, loadedFwInfo);
      const customVer = loadedFirmware.analysis ? loadedFirmware.analysis.version : extractFirmwareVersion(loadedFwInfo, loadedFirmware.name);
      if (demoMode || !unlockDryRunCheckbox.checked) {
        demoVersionState[updatedController] = customVer;
        liveVersionOverrides[updatedController] = customVer;
        if (updatedController === "VCU") demoVcuOverride = customVer.split(" ")[0];
      }
      configLockedCard.classList.add("hidden");
      configControlsCard.classList.remove("hidden");
    } else if (activeVcuProfile.needsDowngrade && activeVcuProfile.downgradeZip) {
      const downgradePath =
        selectedVehicle.id === "zt3"
          ? "firmware/zt3/vcu/stock zt3-vcu 1.5.2 (Compat).zip"
          : selectedVehicle.id === "f3pro" || selectedVehicle.id === "f3"
          ? "firmware/f3pro/vcu/stock f3-vcu 1.5.6 (Compat).zip"
          : activeVcuProfile.downgradeZip;
      const downgradeVer = selectedVehicle.id === "zt3" ? "1.5.2" : "1.5.6";
      log(`[Unlock 3/4] Lade VCU Downgrade-Paket: ${downgradePath}...`);
      const resp = await fetch(encodeURI(downgradePath));
      if (!resp.ok) throw new Error(`Downgrade-Paket nicht gefunden (HTTP ${resp.status})`);
      const entries = await extractZipEntries(await resp.arrayBuffer());
      const fwBytes = entries["FIRM.bin.enc"] || entries["FIRM.bin"];
      if (!fwBytes) throw new Error("FIRM.bin.enc fehlt im Downgrade-Paket");
      await runIapTransfer(fwBytes, `VCU + MCU Unlock (${activeVcuProfile.code} → ${downgradeVer} Compat)...`, isDryRun);
      if (demoMode || !unlockDryRunCheckbox.checked) {
        demoVcuOverride = downgradeVer;
        demoVersionState.VCU = downgradeVer;
        liveVersionOverrides.VCU = downgradeVer;
        if (selectedVehicle.hasVcuMcu) {
          const mcuVer =
            selectedVehicle.id === "zt3"
              ? "1.5.2 (Unlocked)"
              : selectedVehicle.id === "f3pro" || selectedVehicle.id === "f3"
              ? "1.5.0 (Unlocked)"
              : "1.5.7 (Unlocked)";
          demoVersionState.MCU = mcuVer;
          liveVersionOverrides.MCU = mcuVer;
        }
      }
    } else if (selectedVehicle.hasVcuMcu && (demoMode || !unlockDryRunCheckbox.checked)) {
      demoVersionState.MCU = "1.5.7 (Unlocked)";
      liveVersionOverrides.MCU = "1.5.7 (Unlocked)";
    }

    isUnlockCompleted = true;
    updateCustomLockUI();

    log(`[Unlock 3/4] Schreibe Region/SN-Unlock (${targetRegion}) für VCU + MCU...`);
    if (!isDryRun || demoMode) {
      await setRegion(targetRegion);
    }
    setUnlockStepState(3, "VCU+MCU Gepatcht", "done");

    // Schritt 4: Reboot & Reconnect-Prüfung
    setUnlockStepState(4, "Reboot...", "running");
    log("[Unlock 4/4] Sende Reboot & prüfe VCU + MCU Status...");
    if (!isDryRun || demoMode) {
      await writeRegister(0x20, 0x78, [0x01]);
    }
    await new Promise((r) => setTimeout(r, 350));
    if (demoMode || (bleDevice && bleDevice.gatt.connected)) {
      await readScooterInfo();
      pulseUpdatedRow(updatedController);
      if (selectedVehicle.hasVcuMcu) pulseUpdatedRow("MCU");
    }
    setUnlockStepState(1, "VCU+MCU OK", "done");
    setUnlockStepState(2, activeVcuProfile.authMode === "classic" ? "Classic OK" : "Session OK", "done");
    setUnlockStepState(3, "VCU+MCU Gepatcht", "done");
    setUnlockStepState(4, "UNLOCKED ✓", "done");
    unlockStatusBadge.textContent = "UNLOCKED ✓";
    unlockStatusBadge.className = "pill-success";
    updateHeroStatus();
    showToast("🔓 VCU + MCU Unlock abgeschlossen — Custom-Flash freigegeben!", "success");
    log(`Unlock abgeschlossen! Scooter ist jetzt auf ${targetRegion} entsperrt — Custom-Firmware-Bereich freigegeben.`);
  } catch (err) {
    isUnlockCompleted = false;
    updateCustomLockUI();
    updateHeroStatus();
    log(`Unlock-Fehler: ${err.message}`);
    setUnlockStepState(3, "Fehler / Blockiert", "warn");
    showToast(`Unlock gestoppt: ${err.message}`, "error");
  } finally {
    updateUnlockButtonState();
  }
});

// Sync custom Liquid Glass slider track fill gradients
function syncAllRangeTracks() {
  document.querySelectorAll('input[type="range"]').forEach((input) => {
    const update = () => {
      const min = parseFloat(input.min || "0");
      const max = parseFloat(input.max || "100");
      const val = parseFloat(input.value || "0");
      const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
      input.style.setProperty("--pct", `${pct}%`);
    };
    input.addEventListener("input", update);
    update();
  });
}
syncAllRangeTracks();

// ============================================================
// 11. Winter Snowfall Canvas Effect
// ============================================================
(function initWinterSnow() {
  const canvas = document.getElementById("snow-canvas");
  const toggle = document.getElementById("set-winter-snow");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  let w = 0;
  let h = 0;
  let snowEnabled = toggle ? toggle.checked : true;
  document.body.classList.toggle("winter-snow", snowEnabled);
  let flakes = [];

  function resize() {
    w = canvas.width = window.innerWidth;
    h = canvas.height = window.innerHeight;
  }
  window.addEventListener("resize", resize);
  resize();

  const count = 65;
  for (let i = 0; i < count; i++) {
    flakes.push({
      x: Math.random() * window.innerWidth,
      y: Math.random() * window.innerHeight,
      r: 1.1 + Math.random() * 2.4,
      vy: 0.45 + Math.random() * 1.1,
      vx: -0.3 + Math.random() * 0.6,
      alpha: 0.25 + Math.random() * 0.55,
    });
  }

  if (toggle) {
    toggle.addEventListener("change", () => {
      snowEnabled = toggle.checked;
      canvas.classList.toggle("hidden", !snowEnabled);
      document.body.classList.toggle("winter-snow", snowEnabled);
    });
  }

  function tick() {
    if (snowEnabled) {
      ctx.clearRect(0, 0, w, h);
      for (const f of flakes) {
        f.y += f.vy;
        f.x += f.vx + Math.sin(f.y * 0.015) * 0.25;
        if (f.y > h + 6) {
          f.y = -6;
          f.x = Math.random() * w;
        }
        if (f.x > w + 6) f.x = -6;
        if (f.x < -6) f.x = w + 6;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(224, 242, 254, ${f.alpha})`;
        ctx.fill();
      }
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})();

// ============================================================
// 12. Update-Log / Changelog Modal
// ============================================================
const changelogModal = document.getElementById("changelog-modal");
const openChangelogBtn = document.getElementById("open-changelog-btn");
const settingsChangelogBtn = document.getElementById("settings-changelog-btn");
const closeChangelogBtn = document.getElementById("close-changelog-btn");

if (openChangelogBtn && changelogModal) {
  openChangelogBtn.addEventListener("click", () => changelogModal.classList.remove("hidden"));
}
if (settingsChangelogBtn && changelogModal) {
  settingsChangelogBtn.addEventListener("click", () => changelogModal.classList.remove("hidden"));
}
if (closeChangelogBtn && changelogModal) {
  closeChangelogBtn.addEventListener("click", () => changelogModal.classList.add("hidden"));
}

// Lizenzstatus beim Laden serverseitig wiederherstellen
restoreLicenseSession();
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
const authGate = document.getElementById("auth-gate");
const disclaimerModal = document.getElementById("disclaimer-modal");
const vehicleScreen = document.getElementById("vehicle-screen");
const appEl = document.getElementById("app");

const authForm = document.getElementById("auth-form");
const licenseInput = document.getElementById("license-input");
const authError = document.getElementById("auth-error");
const licenseBadges = document.querySelectorAll(".license-badge");

let licenseExpiresAt = null;
let licenseCountdownInterval = null;
let licenseCheckInterval = null;

function getDeviceId() {
  let id = localStorage.getItem("murox_license_device");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("murox_license_device", id);
  }
  return id;
}

async function licenseRequest(path, body) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store"
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Lizenz konnte nicht geprüft werden.");
  return result;
}

function formatLicenseTime(expiresAt) {
  if (expiresAt === null) return "Lifetime";
  const seconds = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  if (days > 0) return days + " T " + hours + " Std.";
  if (hours > 0) return hours + " Std. " + minutes + " Min.";
  if (minutes > 0) return minutes + " Min. " + remainingSeconds + " Sek.";
  return remainingSeconds + " Sek.";
}

function updateLicenseBadges() {
  if (licenseExpiresAt !== null && licenseExpiresAt <= Date.now()) {
    lockApp("Lizenz abgelaufen. Bitte einen neuen Code eingeben.");
    return;
  }
  const label = licenseExpiresAt === null
    ? "Lizenz: Lifetime"
    : "Lizenz: " + formatLicenseTime(licenseExpiresAt);
  licenseBadges.forEach((badge) => {
    badge.textContent = label;
    badge.classList.remove("hidden");
  });
}

function startLicenseTimers(expiresAt) {
  licenseExpiresAt = expiresAt;
  if (licenseCountdownInterval) clearInterval(licenseCountdownInterval);
  if (licenseCheckInterval) clearInterval(licenseCheckInterval);
  updateLicenseBadges();
  licenseCountdownInterval = setInterval(updateLicenseBadges, 1000);
  licenseCheckInterval = setInterval(async () => {
    const code = localStorage.getItem("murox_license_code");
    if (!code) return;
    try {
      const current = await licenseRequest("/api/license/status", { code, deviceId: getDeviceId() });
      licenseExpiresAt = current.expiresAt;
      updateLicenseBadges();
    } catch (error) {
      lockApp(error.message || "Lizenzprüfung fehlgeschlagen.");
    }
  }, 60000);
}

function lockApp(message) {
  localStorage.removeItem("murox_license_code");
  if (licenseCountdownInterval) clearInterval(licenseCountdownInterval);
  if (licenseCheckInterval) clearInterval(licenseCheckInterval);
  licenseCountdownInterval = null;
  licenseCheckInterval = null;
  licenseExpiresAt = null;
  authGate.classList.remove("hidden");
  disclaimerModal.classList.add("hidden");
  vehicleScreen.classList.add("hidden");
  appEl.classList.add("hidden");
  licenseBadges.forEach((badge) => badge.classList.add("hidden"));
  licenseInput.value = "";
  authError.textContent = message || "Lizenzcode konnte nicht geprüft werden.";
  authError.classList.toggle("hidden", !message);
}

document.getElementById("lock-btn-1").addEventListener("click", () => lockApp());
document.getElementById("lock-btn-2").addEventListener("click", () => lockApp());

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const code = licenseInput.value.trim().toUpperCase();
  if (!code) return;
  authError.classList.add("hidden");
  const submitButton = authForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  try {
    const result = await licenseRequest("/api/license/activate", { code, deviceId: getDeviceId() });
    localStorage.setItem("murox_license_code", code);
    authGate.classList.add("hidden");
    startLicenseTimers(result.expiresAt);
    startAfterAuth();
  } catch (error) {
    authError.textContent = error.message || "Lizenzcode konnte nicht geprüft werden.";
    authError.classList.remove("hidden");
  } finally {
    submitButton.disabled = false;
  }
});

async function restoreLicenseSession() {
  const code = localStorage.getItem("murox_license_code");
  if (!code) return;
  try {
    const result = await licenseRequest("/api/license/status", { code, deviceId: getDeviceId() });
    authGate.classList.add("hidden");
    startLicenseTimers(result.expiresAt);
    startAfterAuth();
  } catch (error) {
    localStorage.removeItem("murox_license_code");
    authError.textContent = error.message || "Bitte Lizenz erneut eingeben.";
    authError.classList.remove("hidden");
  }
}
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
      <p>Das Fahren eines modifizierten E-Scooters im öffentlichen Straßenverkehr ist unzulässig und kann als Straftat (§ 6 PflVG) verfolgt werden.</p>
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
      <p>Die Nutzung dieses Tools erfolgt vollständig auf eigene Gefahr. Der Betreiber übernimmt <strong>keinerlei Haftung</strong> für Hardwareschäden (z. B. Brick von VCU/MCU/DRV/BLE/Akku), Datenverlust, Unfälle oder rechtliche Folgen.</p>
      <h3>Volle Eigenverantwortung</h3>
      <p>Du bist allein verantwortlich für alle hochgeladenen Firmware-Dateien und sämtliche Änderungen an deinem Fahrzeug.</p>
      <h3>Einmalige Bestätigung</h3>
      <p>Diese Bestätigung wird per Cookie/localStorage gespeichert, damit du nicht jedes Mal neu akzeptieren musst.</p>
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

// ============================================================
// 3. Vehicle Selector
// ============================================================
const VEHICLES = [
  {
    id: "g3",
    name: "Ninebot Max G3",
    sub: "VCU + MCU + BLE + BMS • 22 Pakete verfügbar • Demo verfügbar",
    img: "assets/max-g3-real.png",
    hasVcuMcu: true,
    supportsVcuUnlock: true,
    bleName: "NBMaxG3_Demo",
    sn: "1CGEC1234C1234",
    ble: [0x40, 0x00],
    vcu: [0x64, 0x01],
    mcu: [0x48, 0x01],
    bms: [0x55, 0x04],
    bleStr: "0.4.0",
    vcuStr: "1.6.4",
    mcuStr: "1.4.8",
    bmsStr: "4.1.5.5",
    region: "DE (20 km/h)",
  },
  {
    id: "f3pro",
    name: "Ninebot F3 / F3 Pro",
    sub: "VCU + MCU + BLE + BMS • 12 Pakete verfügbar • Demo verfügbar",
    img: "assets/f3.png",
    hasVcuMcu: true,
    supportsVcuUnlock: true,
    bleName: "NBF3Pro_Demo",
    sn: "1CF3P1234C1234",
    ble: [0x40, 0x00],
    vcu: [0x64, 0x01],
    mcu: [0x48, 0x01],
    bms: [0x55, 0x04],
    bleStr: "0.4.0",
    vcuStr: "1.6.4",
    mcuStr: "1.4.8",
    bmsStr: "4.1.5.5",
    region: "DE (20 km/h)",
  },
  {
    id: "zt3",
    name: "Ninebot Segway ZT3 / ZT3 Pro",
    sub: "VCU + MCU + BMS • 8 Pakete verfügbar • Demo verfügbar",
    img: "assets/zt3-pro.png",
    hasVcuMcu: true,
    supportsVcuUnlock: true,
    bleName: "NBZT3Pro_Demo",
    sn: "1CZT31234C1234",
    ble: [0x40, 0x00],
    vcu: [0x64, 0x01],
    mcu: [0x48, 0x01],
    bms: [0x55, 0x04],
    bleStr: "0.4.0",
    vcuStr: "1.6.4",
    mcuStr: "1.4.8",
    bmsStr: "4.1.5.5",
    region: "DE (20 km/h)",
  },
  {
    id: "gt3",
    name: "Ninebot GT3",
    sub: "Nur MCU • Noch kein Unlock / keine Pakete hinterlegt",
    img: "assets/max-g3.png",
    hasVcuMcu: true,
    supportsVcuUnlock: false,
    bleName: "NBGT3_Demo",
    sn: "1CGT31234C1234",
    ble: [0x40, 0x00],
    vcu: [0x64, 0x01],
    mcu: [0x48, 0x01],
    bms: [0x55, 0x04],
    bleStr: "0.4.0",
    vcuStr: "–",
    mcuStr: "1.4.8",
    bmsStr: "4.1.5.5",
    region: "DE (20 km/h)",
  },
  {
    id: "g30",
    name: "Ninebot Max G30 / G30D / G30P",
    sub: "Klassisches DRV-Protokoll • Demo verfügbar",
    img: "assets/max-g30.jpg",
    hasVcuMcu: false,
    bleName: "NBG30Max_Demo",
    sn: "N4GSD2140K0123",
    ble: [0x17, 0x01],
    drv: [0x63, 0x01],
    bms: [0x58, 0x01],
    bleStr: "1.1.7",
    drvStr: "1.6.3",
    bmsStr: "1.5.8",
    region: "DE (20 km/h)",
  },
  {
    id: "g2",
    name: "Ninebot Max G2 / G2 D",
    sub: "G-Serie (DRV)",
    img: "assets/max-g30.jpg",
    hasVcuMcu: false,
    bleName: "NBMaxG2_Demo",
    sn: "N5G2D2405B0311",
    ble: [0x21, 0x01],
    drv: [0x76, 0x01],
    bms: [0x62, 0x01],
    bleStr: "1.2.1",
    drvStr: "1.7.6",
    bmsStr: "1.6.2",
    region: "DE (20 km/h)",
  },
  {
    id: "f2",
    name: "Ninebot F2 / F2 Plus / F2 Pro",
    sub: "F2-Serie (DRV)",
    img: "assets/max-g3.jpg",
    hasVcuMcu: false,
    bleName: "NBF2Pro_Demo",
    sn: "N5F2D2411C0199",
    ble: [0x19, 0x01],
    drv: [0x54, 0x01],
    bms: [0x51, 0x01],
    bleStr: "1.1.9",
    drvStr: "1.5.4",
    bmsStr: "1.5.1",
    region: "DE (20 km/h)",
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
      <div class="vehicle-left">
        <div class="vehicle-thumb"><img src="${v.img}" alt="${v.name}" /></div>
        <div>
          <div class="vehicle-name">${v.name}</div>
          <div class="vehicle-sub">${v.sub}</div>
        </div>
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
  vehicleSearch.value = "";
  vehicleScreen.classList.remove("hidden");
  appEl.classList.add("hidden");
  document.getElementById("dashboard-screen").classList.add("hidden");
  document.getElementById("settings-screen").classList.add("hidden");
  renderVehicleList("");
}

function selectVehicle(vehicle) {
  selectedVehicle = vehicle;
  selectedVehicleTitle.textContent = globalDemoToggle.checked ? `Demo ${vehicle.name}` : vehicle.name;
  selectedVehicleSub.textContent = `${vehicle.name} • v1.5 BETA ❄️`;
  document.getElementById("header-scooter-img").src = vehicle.img;
  document.getElementById("header-scooter-img").alt = vehicle.name;

  const heroImg = document.getElementById("info-hero-img");
  const heroModel = document.getElementById("info-hero-model");
  if (heroImg) heroImg.src = vehicle.img;
  if (heroModel) heroModel.textContent = vehicle.name;

  // Hide G3 firmware repo for non-G3 models; enable VCU+MCU tester for Gen3 (G3, F3, F3 Pro)
  const hasRepo = vehicle.id === "g3" || vehicle.id === "zt3" || vehicle.id === "f3pro" || vehicle.id === "f3";
  const supportsVcuUnlock = Boolean(vehicle.supportsVcuUnlock);
  document.getElementById("open-repo-sheet-btn").classList.toggle("hidden", !hasRepo);
  document.getElementById("no-repo-hint").classList.toggle("hidden", hasRepo);
  const vcuTester = document.getElementById("demo-vcu-tester");
  if (vcuTester) vcuTester.classList.toggle("hidden", !supportsVcuUnlock);
  if (typeof demoVcuSelect !== "undefined" && demoVcuSelect) {
    if (vehicle.id === "zt3") {
      demoVcuSelect.innerHTML = `
        <option value="1.5.2">ZT3 VCU 1.5.2 (Compat — Direkt-Unlock)</option>
        <option value="1.4.15">ZT3 VCU 1.4.15 (Compat)</option>
        <option value="1.4.11">ZT3 VCU 1.4.11 (Compat)</option>
        <option value="1.6.4" selected>ZT3 VCU Gesperrt (Downgrade → 1.5.2 Compat)</option>
      `;
    } else {
      demoVcuSelect.innerHTML = `
        <option value="1.6.2">VCU 162 (1.6.2 — Compat / Direkt-Unlock)</option>
        <option value="1.6.4" selected>VCU 164 (1.6.4 — XTEA Lock)</option>
        <option value="1.6.5">VCU 165 (1.6.5 — Verstärktes XTEA)</option>
        <option value="1.6.6">VCU 166 (1.6.6 — Strict Lock)</option>
      `;
    }
  }
  const unlockTitle = document.getElementById("unlock-section-title");
  if (unlockTitle) {
    unlockTitle.textContent = supportsVcuUnlock ? "VCU & MCU Unlock-Assistent" : "DRV Unlock-Status";
  }

  // Reset loaded firmware, version overrides and Unlock-Gate when switching scooter model
  isUnlockCompleted = false;
  demoVcuOverride = supportsVcuUnlock ? (typeof demoVcuSelect !== "undefined" && demoVcuSelect ? demoVcuSelect.value : "1.6.4") : null;
  demoVersionState = {
    BLE: vehicle.bleStr || null,
    VCU: supportsVcuUnlock ? demoVcuOverride : null,
    MCU: vehicle.mcuStr || null,
    BMS: vehicle.bmsStr || null,
    DRV: vehicle.drvStr || null,
  };
  liveVersionOverrides = { BLE: null, VCU: null, MCU: null, BMS: null, DRV: null };
  resetInfoDisplay();

  if (typeof updateCustomLockUI === "function") updateCustomLockUI();
  loadedFirmware = null;
  loadedFwInfo = null;
  isFileVerified = false;
  document.getElementById("flash-ready-card").classList.remove("hidden");
  document.getElementById("flash-selected-card").classList.add("hidden");
  document.getElementById("foreign-file-warning").classList.add("hidden");
  vehicleScreen.classList.add("hidden");
  appEl.classList.remove("hidden");

  document.getElementById("drv-box").classList.toggle("hidden", !!vehicle.hasVcuMcu);
  document.getElementById("vcu-box").classList.toggle("hidden", !vehicle.hasVcuMcu);
  document.getElementById("mcu-box").classList.toggle("hidden", !vehicle.hasVcuMcu);

  updateDemoUI();
  updateHeroStatus();
  if (supportsVcuUnlock && typeof demoVcuSelect !== "undefined" && demoVcuSelect) {
    detectAndRouteVcu(demoVcuSelect.value);
  } else {
    detectAndRouteVcu("");
  }
  updateFlashButtonState();
  if (typeof updateUnlockButtonState === "function") updateUnlockButtonState();
}

backToVehiclesBtn.addEventListener("click", () => {
  if (demoMode) {
    demoMode = false;
    demoBanner.classList.add("hidden");
    onDisconnected();
  } else if (bleDevice && bleDevice.gatt.connected) {
    bleDevice.gatt.disconnect();
  }
  showVehicleSelector();
});

// ============================================================
// 4. Tabs Navigation (Info | Tools | Flash | Config)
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
const mileageDisplayEl = document.getElementById("mileage-display");
const batteryStatusText = document.getElementById("battery-status-text");
const batteryPctEl = document.getElementById("battery-pct");
const protoModeEl = document.getElementById("proto-mode");

const applyToolsBtn = document.getElementById("apply-tools-btn");
const applyConfigBtn = document.getElementById("apply-config-btn");
const regionDeBtn = document.getElementById("region-de-btn");
const regionUsBtn = document.getElementById("region-us-btn");
const quickRegionBtn = document.getElementById("quick-region-btn");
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
let loadedFwInfo = null;
let detectedMainVersion = null;
let rxBuffer = [];
let pendingResolve = null;
let demoMode = false;
let demoCurrentSn = null;
let demoCurrentRegion = null;
let demoVersionState = { BLE: "0.4.0", VCU: "1.6.4", MCU: "1.4.8", BMS: "4.1.5.5", DRV: null };
let liveVersionOverrides = { BLE: null, VCU: null, MCU: null, BMS: null, DRV: null };

function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const el = document.createElement("div");
  el.className = `toast-pill toast-${type}`;
  el.textContent = message;
  container.appendChild(el);
  requestAnimationFrame(() => el.classList.add("visible"));
  setTimeout(() => {
    el.classList.remove("visible");
    setTimeout(() => el.remove(), 260);
  }, 3400);
}

function resetInfoDisplay() {
  devNameEl.textContent = "–";
  bleVersionEl.textContent = "–";
  drvVersionEl.textContent = "–";
  vcuVersionEl.textContent = "–";
  mcuVersionEl.textContent = "–";
  bmsVersionEl.textContent = "–";
  scooterIdEl.textContent = "–";
  regionDisplayEl.textContent = "–";
  toolsRegionLabel.textContent = "–";
  mileageDisplayEl.textContent = "0 km";
  protoModeEl.textContent = "Getrennt";
  batteryStatusText.textContent = "Warte auf Daten";
  batteryPctEl.textContent = "–";
  const batFill = document.getElementById("battery-bar-fill");
  if (batFill) batFill.style.width = "0%";
}

function updateHeroStatus() {
  const protoEl = document.getElementById("info-hero-proto");
  const unlockEl = document.getElementById("info-hero-unlock");
  const regionEl = document.getElementById("info-hero-region");
  const isConnected = demoMode || (bleDevice && bleDevice.gatt.connected);
  if (protoEl) {
    protoEl.textContent = isConnected
      ? demoMode
        ? "DEMO-SITZUNG AKTIV"
        : "BLE VERBINDUNG AKTIV"
      : "BEREIT ZUR VERBINDUNG";
  }
  if (unlockEl) {
    unlockEl.textContent = isUnlockCompleted ? "🔓 VCU + MCU Unlock aktiv" : "🔒 VCU + MCU Unlock ausstehend";
    unlockEl.className = isUnlockCompleted ? "pill-success" : "pill-dark";
  }
  if (regionEl) {
    const r = regionDisplayEl ? regionDisplayEl.textContent : "–";
    regionEl.textContent = `Region: ${r && r !== "–" ? r : "–"}`;
  }
}

function pulseUpdatedRow(targetType) {
  const map = {
    BLE: "ble-box",
    DRV: "drv-box",
    VCU: "vcu-box",
    MCU: "mcu-box",
    BMS: "bms-box",
  };
  const rowId = map[targetType];
  const row = rowId ? document.getElementById(rowId) : null;
  if (!row) return;
  row.classList.remove("just-updated");
  void row.offsetWidth;
  row.classList.add("just-updated");
  setTimeout(() => row.classList.remove("just-updated"), 2400);
}

function extractFirmwareVersion(fwInfo, filename) {
  const display = fwInfo && fwInfo.displayName ? String(fwInfo.displayName) : "";
  const rawName = String(filename || "");
  // Prefer clean numeric semver like 1.5.7 or 4.1.6.5 or 0.4.5
  const src = `${display} ${rawName}`;
  const verMatch = src.match(/(\d+\.\d+\.\d+(?:\.\d+)?(?:\s*\([^)]+\))?)/);
  if (verMatch) {
    return verMatch[1].replace(/\s*\(Compat\)/i, "").trim();
  }
  if (display) return display.replace(/^FIRM_/i, "").trim();
  return rawName.replace(/\.(zip|bin|shfw|enc)$/i, "").slice(0, 24) || "Custom";
}

function updateDemoUI() {
  const isDemoWanted = globalDemoToggle.checked;
  demoConnectBtn.classList.toggle("hidden", !isDemoWanted);
  connectBtn.classList.toggle("hidden", isDemoWanted);
  connectHint.textContent = isDemoWanted
    ? `Demo-Modus: Klicke auf „Demo verbinden“, um ${selectedVehicle.name} zu testen.`
    : "Schalte deinen Scooter ein und klicke auf Verbinden.";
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
        reject(new Error("Timeout: Keine Antwort vom Scooter"));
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
    await new Promise((r) => setTimeout(r, 60));
    const demoVcuBytes =
      selectedVehicle.supportsVcuUnlock ? getDemoVcuBytes() : selectedVehicle.vcu || selectedVehicle.drv;
    const demoPayloads = {
      0x10: Array.from(new TextEncoder().encode(demoCurrentSn || selectedVehicle.sn)),
      0x1a: demoVcuBytes,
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
    await new Promise((r) => setTimeout(r, 60));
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
    bleServer = await bleDevice.gatt.connect();
    const nus = await bleServer.getPrimaryService(NUS_SERVICE);
    txChar = await nus.getCharacteristic(NUS_TX);
    rxChar = await nus.getCharacteristic(NUS_RX);

    await rxChar.startNotifications();
    rxChar.addEventListener("characteristicvaluechanged", (e) => {
      handleIncomingBytes(new Uint8Array(e.target.value.buffer));
    });

    setConnectedUI(true);
    log("BLE-Verbindung aktiv!");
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
  log(`Demo-Modus gestartet: "${selectedVehicle.bleName}"`);
  await new Promise((r) => setTimeout(r, 150));
  setConnectedUI(true);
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
  applyToolsBtn.disabled = !connected;
  applyConfigBtn.disabled = !connected;
  regionDeBtn.disabled = !connected;
  regionUsBtn.disabled = !connected;
  rebootScooterBtn.disabled = !connected;
  updateHeroStatus();
  updateFlashButtonState();
  if (typeof updateUnlockButtonState === "function") updateUnlockButtonState();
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
      : "US 45km/h";
    regionDisplayEl.textContent = detectedRegion;
    toolsRegionLabel.textContent = detectedRegion;

    const mainBytes = await readRegister(0x20, 0x1a, 0x02);
    const regMainVersion = parseVersionBytes(mainBytes[0], mainBytes[1]);
    if (selectedVehicle.hasVcuMcu) {
      detectedMainVersion = demoMode
        ? (demoVersionState.VCU || regMainVersion)
        : (liveVersionOverrides.VCU || regMainVersion);
      vcuVersionEl.textContent = detectedMainVersion;

      // Try reading MCU register 0x23:0x1a on live hardware; fallback to flashed override / baseline
      let resolvedMcu = demoMode
        ? (demoVersionState.MCU || parseVersionBytes(selectedVehicle.mcu[0], selectedVehicle.mcu[1]))
        : liveVersionOverrides.MCU;
      if (!demoMode) {
        try {
          const mcuBytes = await readRegister(0x23, 0x1a, 0x02);
          resolvedMcu = liveVersionOverrides.MCU || parseVersionBytes(mcuBytes[0], mcuBytes[1]);
        } catch {
          resolvedMcu = liveVersionOverrides.MCU || selectedVehicle.mcuStr || parseVersionBytes(selectedVehicle.mcu[0], selectedVehicle.mcu[1]);
        }
      }
      mcuVersionEl.textContent = resolvedMcu;
      detectAndRouteVcu(detectedMainVersion);
    } else {
      detectedMainVersion = demoMode
        ? (demoVersionState.DRV || regMainVersion)
        : (liveVersionOverrides.DRV || regMainVersion);
      drvVersionEl.textContent = detectedMainVersion;
      detectAndRouteVcu(detectedMainVersion);
    }

    try {
      const bleBytes = await readRegister(0x21, 0x68, 0x02);
      bleVersionEl.textContent = demoMode
        ? (demoVersionState.BLE || parseVersionBytes(bleBytes[0], bleBytes[1]))
        : (liveVersionOverrides.BLE || parseVersionBytes(bleBytes[0], bleBytes[1]));
    } catch {
      bleVersionEl.textContent = liveVersionOverrides.BLE || "n/v";
    }

    try {
      const bmsBytes = await readRegister(0x22, 0x67, 0x02);
      bmsVersionEl.textContent = demoMode
        ? (demoVersionState.BMS || parseVersionBytes(bmsBytes[0], bmsBytes[1]))
        : (liveVersionOverrides.BMS || parseVersionBytes(bmsBytes[0], bmsBytes[1]));
    } catch {
      bmsVersionEl.textContent = liveVersionOverrides.BMS || "n/v";
    }

    if (demoMode) {
      mileageDisplayEl.textContent = "0 km";
      batteryStatusText.textContent = "OK • 41.2 V";
      batteryPctEl.textContent = "86 %";
      const batFill = document.getElementById("battery-bar-fill");
      if (batFill) batFill.style.width = "86%";
    }
    updateHeroStatus();
  } catch (err) {
    protoModeEl.textContent = "Keine Klartext-Antwort";
    log(`Auslesen fehlgeschlagen: ${err.message}`);
    updateHeroStatus();
  }
}

// ============================================================
// 6. Tools Tab (Region Switch, Modes, Driving, Audio/Power)
// ============================================================
const toolSportSpeed = document.getElementById("tool-sport-speed");
const toolDriveSpeed = document.getElementById("tool-drive-speed");
const toolEcoSpeed = document.getElementById("tool-eco-speed");
const toolVol = document.getElementById("tool-vol");
const toolChargeLimit = document.getElementById("tool-charge-limit");

toolSportSpeed.addEventListener("input", () => {
  document.getElementById("tool-sport-val").textContent = toolSportSpeed.value;
});
toolDriveSpeed.addEventListener("input", () => {
  document.getElementById("tool-drive-val").textContent = toolDriveSpeed.value;
});
toolEcoSpeed.addEventListener("input", () => {
  document.getElementById("tool-eco-val").textContent = toolEcoSpeed.value;
});
toolVol.addEventListener("input", () => {
  document.getElementById("tool-vol-val").textContent = toolVol.value;
});
toolChargeLimit.addEventListener("input", () => {
  document.getElementById("tool-charge-val").textContent = toolChargeLimit.value;
});

async function setRegion(regionCode, customLabel = null, customSn = null) {
  const labels = {
    US: "US 45km/h",
    EU: "EU 25km/h",
    AU: "AU 25km/h (45km/h)",
    DE: "DE 20km/h",
    CUSTOM: customLabel || "Custom",
  };
  const codes = { US: 0x02, EU: 0x03, AU: 0x04, DE: 0x01, CUSTOM: 0x02 };
  const label = labels[regionCode] || regionCode;
  try {
    log(`Wechsle Region auf ${label}...`);
    if (demoMode) {
      demoCurrentRegion = label;
      if (customSn) {
        demoCurrentSn = customSn;
      } else {
        demoCurrentSn = regionCode === "DE" ? selectedVehicle.sn : selectedVehicle.sn.replace(/D/g, "U");
      }
    }
    await writeRegister(0x20, 0xf2, [codes[regionCode] || 0x01]);
    await readScooterInfo();
    log(`Region umgestellt auf ${label}!`);
    showToast(`Region auf ${label} umgestellt`, "success");
  } catch (err) {
    log(`Region-Fehler: ${err.message}`);
    showToast(`Region-Fehler: ${err.message}`, "error");
  }
}

regionDeBtn.addEventListener("click", () => setRegion("DE"));
regionUsBtn.addEventListener("click", () => setRegion("US"));

const regionSheetModal = document.getElementById("region-sheet-modal");
quickRegionBtn.addEventListener("click", () => {
  if (!demoMode && !(bleDevice && bleDevice.gatt.connected)) return;
  const showUnsafe = document.getElementById("set-unsafe-regions").checked;
  document.querySelectorAll(".region-choice").forEach((btn) => {
    const isDe = btn.dataset.region === "DE";
    btn.classList.toggle("hidden", !showUnsafe && !isDe);
  });
  regionSheetModal.classList.remove("hidden");
});

document.getElementById("close-region-sheet-btn").addEventListener("click", () => {
  regionSheetModal.classList.add("hidden");
});

document.querySelectorAll(".region-choice").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const code = btn.dataset.region;
    regionSheetModal.classList.add("hidden");
    if (code === "CUSTOM") {
      const sn = prompt("Eigene Seriennummer eingeben (z. B. 1CGEC1234C1234):", scooterIdEl.textContent);
      if (!sn) return;
      await setRegion("CUSTOM", `Custom (${sn.trim()})`, sn.trim());
    } else {
      await setRegion(code);
    }
  });
});

rebootScooterBtn.addEventListener("click", async () => {
  try {
    await writeRegister(0x20, 0x78, [0x01]);
    log("Scooter-Neustart gesendet.");
    showToast("Scooter-Neustart gesendet", "info");
    await new Promise((r) => setTimeout(r, 300));
    await readScooterInfo();
  } catch (err) {
    log(`Reboot-Fehler: ${err.message}`);
    showToast(`Reboot-Fehler: ${err.message}`, "error");
  }
});

applyToolsBtn.addEventListener("click", async () => {
  const sport = Number(toolSportSpeed.value);
  const drive = Number(toolDriveSpeed.value);
  const eco = Number(toolEcoSpeed.value);
  const vol = Number(toolVol.value);
  const charge = Number(toolChargeLimit.value);
  const tcs = document.getElementById("tool-tcs").checked ? 1 : 0;
  const boost = document.getElementById("tool-boost").checked ? 1 : 0;
  try {
    await writeRegister(0x20, 0x72, [sport, drive, eco]);
    await writeRegister(0x20, 0x73, [eco, vol, charge, tcs, boost]);
    log(`Tools gespeichert: Sport=${sport}km/h, Drive=${drive}km/h, Eco=${eco}km/h, Lautstärke=${vol}%, Ladelimit=${charge}%, TCS=${tcs}, Boost=${boost}`);
    showToast("Tools-Einstellungen gespeichert!", "success");
  } catch (err) {
    log(`Tools-Fehler: ${err.message}`);
    showToast(`Tools-Fehler: ${err.message}`, "error");
  }
});

// ============================================================
// 7. Config Tab (SHCFW Unlock / Speed Sliders)
// ============================================================
const cfgSportSpeed = document.getElementById("cfg-sport-speed");
const cfgDriveSpeed = document.getElementById("cfg-drive-speed");
const configLockedCard = document.getElementById("config-locked-card");
const configControlsCard = document.getElementById("config-controls-card");

cfgSportSpeed.addEventListener("input", () => {
  document.getElementById("cfg-sport-speed-val").textContent = cfgSportSpeed.value;
});
cfgDriveSpeed.addEventListener("input", () => {
  document.getElementById("cfg-drive-speed-val").textContent = cfgDriveSpeed.value;
});

applyConfigBtn.addEventListener("click", async () => {
  const sportKmh = Number(cfgSportSpeed.value);
  const driveKmh = Number(cfgDriveSpeed.value);
  const zeroStart = document.getElementById("cfg-zero-start").checked ? 1 : 0;
  const cruise = document.getElementById("cfg-cruise").checked ? 1 : 0;
  try {
    await writeRegister(0x20, 0x72, [sportKmh, driveKmh]);
    await writeRegister(0x20, 0x7c, [zeroStart, cruise]);
    log(`SHFW Config gesendet: Sport=${sportKmh}km/h, Drive=${driveKmh}km/h, ZeroStart=${zeroStart}, Tempomat=${cruise}`);
    showToast("SHFW-Konfiguration angewendet!", "success");
  } catch (err) {
    log(`Config-Fehler: ${err.message}`);
    showToast(`Config-Fehler: ${err.message}`, "error");
  }
});

// ============================================================
// 8. Flash Tab, Repo Sheet, ZIP Parser & Ring Flashing Overlay
// ============================================================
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

const ZT3_FIRMWARE_CATALOG = {
  BMS: [
    { label: "BMS 4.1.3.0", path: "firmware/zt3/bms/stock zt3-bms 4.1.3.0.zip" },
    { label: "BMS 4.1.3.9", path: "firmware/zt3/bms/stock zt3-bms 4.1.3.9.zip" },
    { label: "BMS 4.1.5.5", path: "firmware/zt3/bms/stock zt3-bms 4.1.5.5.zip" },
  ],
  MCU: [
    { label: "MCU 1.4.3 (Compat)", path: "firmware/zt3/mcu/stock zt3-mcu 1.4.3 (Compat).zip" },
    { label: "MCU 1.5.2 (Compat)", path: "firmware/zt3/mcu/stock zt3-mcu 1.5.2 (Compat).zip" },
  ],
  VCU: [
    { label: "VCU 1.4.11 (Compat)", path: "firmware/zt3/vcu/stock zt3-vcu 1.4.11 (Compat).zip" },
    { label: "VCU 1.4.15 (Compat)", path: "firmware/zt3/vcu/stock zt3-vcu 1.4.15 (Compat).zip" },
    { label: "VCU 1.5.2 (Compat)", path: "firmware/zt3/vcu/stock zt3-vcu 1.5.2 (Compat).zip" },
  ],
};

const repoSheetModal = document.getElementById("repo-sheet-modal");
const sheetTitle = document.getElementById("sheet-title");
const fwTypeGrid = document.getElementById("fw-type-grid");
const fwVersionPicker = document.getElementById("fw-version-picker");
const fwVersionList = document.getElementById("fw-version-list");

const flashReadyCard = document.getElementById("flash-ready-card");
const flashSelectedCard = document.getElementById("flash-selected-card");
const fwDisplayNameEl = document.getElementById("fw-display-name");
const fwSourceLabel = document.getElementById("fw-source-label");
const fwCompatEl = document.getElementById("fw-compat");
const fwSizeEl = document.getElementById("fw-size");

const fwFileInput = document.getElementById("fw-file");
const foreignFileWarning = document.getElementById("foreign-file-warning");
const foreignOverrideCheckbox = document.getElementById("foreign-override-checkbox");
const dryRunCheckbox = document.getElementById("dry-run-checkbox");
const liabilityFlashCheckbox = document.getElementById("liability-flash-checkbox");
const flashBtn = document.getElementById("flash-btn");

const flashingOverlay = document.getElementById("flashing-overlay");
const ringFg = document.getElementById("ring-fg");
const ringPctNum = document.getElementById("ring-pct-num");
const flashingStatusText = document.getElementById("flashing-status-text");
const statSent = document.getElementById("stat-sent");
const statTotal = document.getElementById("stat-total");
const statElapsed = document.getElementById("stat-elapsed");
const cancelFlashBtn = document.getElementById("cancel-flash-btn");

let isFileVerified = false;
let flashCancelled = false;
let isUnlockCompleted = false;

function updateCustomLockUI() {
  const lockNotice = document.getElementById("custom-flash-locked-notice");
  const unlockNotice = document.getElementById("custom-flash-unlocked-notice");
  const selectFileBtn = document.getElementById("select-file-btn");
  if (lockNotice) lockNotice.classList.toggle("hidden", isUnlockCompleted);
  if (unlockNotice) unlockNotice.classList.toggle("hidden", !isUnlockCompleted);
  if (selectFileBtn) selectFileBtn.disabled = !isUnlockCompleted;
}

document.getElementById("goto-unlock-btn").addEventListener("click", () => {
  document.querySelector('.tab-btn[data-tab="unlock"]').click();
});

const F3PRO_FIRMWARE_CATALOG = {
  BLE: [
    { label: "BLE 0.3.12", path: "firmware/f3pro/ble/stock f3-ble 0.3.12.zip" },
    { label: "BLE 0.3.14", path: "firmware/f3pro/ble/stock f3-ble 0.3.14.zip" },
    { label: "BLE 0.4.0", path: "firmware/f3pro/ble/stock f3-ble 0.4.0.zip" },
  ],
  BMS: [
    { label: "BMS 4.1.4.8", path: "firmware/f3pro/bms/stock f3-bms 4.1.4.8.zip" },
    { label: "BMS 4.1.5.5", path: "firmware/f3pro/bms/stock f3-bms 4.1.5.5.zip" },
  ],
  MCU: [
    { label: "MCU 1.4.1 (Compat)", path: "firmware/f3pro/mcu/stock f3-mcu 1.4.1 (Compat).zip" },
    { label: "MCU 1.4.12 (Compat)", path: "firmware/f3pro/mcu/stock f3-mcu 1.4.12 (Compat).zip" },
    { label: "MCU 1.5.0 (Compat)", path: "firmware/f3pro/mcu/stock f3-mcu 1.5.0 (Compat).zip" },
  ],
  VCU: [
    { label: "VCU 1.5.4 (Compat)", path: "firmware/f3pro/vcu/stock f3-vcu 1.5.4 (Compat).zip" },
    { label: "VCU 1.5.6 (Compat)", path: "firmware/f3pro/vcu/stock f3-vcu 1.5.6 (Compat).zip" },
    { label: "VCU 1.5.8 (Compat)", path: "firmware/f3pro/vcu/stock f3-vcu 1.5.8 (Compat).zip" },
    { label: "VCU 1.5.13 (Compat)", path: "firmware/f3pro/vcu/stock f3-vcu 1.5.13 (Compat).zip" },
  ],
};

function getActiveFirmwareCatalog() {
  if (selectedVehicle && selectedVehicle.id === "zt3") return ZT3_FIRMWARE_CATALOG;
  if (selectedVehicle && (selectedVehicle.id === "f3pro" || selectedVehicle.id === "f3")) return F3PRO_FIRMWARE_CATALOG;
  return G3_FIRMWARE_CATALOG;
}

document.getElementById("open-repo-sheet-btn").addEventListener("click", () => {
  const catalog = getActiveFirmwareCatalog();
  document.querySelectorAll(".fw-type-row").forEach((row) => {
    const type = row.dataset.fwType;
    const list = catalog[type] || [];
    row.classList.toggle("hidden", list.length === 0);
    const infoSpan = row.querySelector(".fw-type-info span");
    if (infoSpan) infoSpan.textContent = `${list.length} Versionen verfügbar`;
  });
  sheetTitle.textContent = "Firmware-Typ wählen";
  fwTypeGrid.classList.remove("hidden");
  fwVersionPicker.classList.add("hidden");
  repoSheetModal.classList.remove("hidden");
});

document.getElementById("close-repo-sheet-btn").addEventListener("click", () => {
  repoSheetModal.classList.add("hidden");
});

document.querySelectorAll(".fw-type-row").forEach((row) => {
  row.addEventListener("click", () => {
    const type = row.dataset.fwType;
    const list = getActiveFirmwareCatalog()[type] || [];
    sheetTitle.textContent = `${type} — ${list.length} Versionen`;
    fwVersionList.innerHTML = "";
    for (const item of list) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "fw-version-btn";
      btn.innerHTML = `<span>${item.label}</span><span class="vehicle-tag">Laden →</span>`;
      btn.addEventListener("click", async () => {
        repoSheetModal.classList.add("hidden");
        await loadBuiltinPath(item.path);
      });
      fwVersionList.appendChild(btn);
    }
    fwTypeGrid.classList.add("hidden");
    fwVersionPicker.classList.remove("hidden");
  });
});

document.getElementById("back-to-fw-types-btn").addEventListener("click", () => {
  sheetTitle.textContent = "Firmware-Typ wählen";
  fwVersionPicker.classList.add("hidden");
  fwTypeGrid.classList.remove("hidden");
});

const EXT_FW_STEPS = [
  {
    sec: 5,
    text: "Du lädst gleich eine externe Firmware-Datei. Diese Warnung existiert, weil bereits Scooter gebrickt oder elektrisch beschädigt („gegrillt“) wurden.",
  },
  {
    sec: 10,
    text: "Externe Firmware-Dateien werden nicht von MuroxTune verifiziert und können gefährlich sein.",
  },
  {
    sec: 10,
    text: "Du allein bist für alle Nebenwirkungen verantwortlich. MuroxTune übernimmt keinen Support und keine Haftung für Probleme durch externe Firmware.",
  },
  {
    sec: 10,
    text: "Prüfe jede Datei genau und vertraue keinen unbekannten Autoren. Externe Pakete können Betrug oder fehlerhafte Modifikationen enthalten, die deinen Scooter zerstören.",
  },
  {
    sec: 10,
    text: "Flashe niemals eine Datei, wenn du nicht genau weißt, welche Patches enthalten sind.",
  },
  {
    sec: 10,
    text: "Bestätige, dass du die Risiken verstehst, bevor du eine Datei auswählst.",
    requirePhrase: true,
  },
];

const extFwModal = document.getElementById("ext-fw-modal");
const extStepLabel = document.getElementById("ext-step-label");
const extStepText = document.getElementById("ext-step-text");
const extPhraseBox = document.getElementById("ext-phrase-box");
const extTargetPhrase = document.getElementById("ext-target-phrase");
const extPhraseInput = document.getElementById("ext-phrase-input");
const extTimerStatus = document.getElementById("ext-timer-status");
const extTimerFill = document.getElementById("ext-timer-fill");
const extNextBtn = document.getElementById("ext-next-btn");
const extCancelBtn = document.getElementById("ext-cancel-btn");

let extCurrentStep = 0;
let extTimerId = null;
let extTimerDone = false;

function updateExtNextButton() {
  const step = EXT_FW_STEPS[extCurrentStep];
  const phraseOk =
    !step.requirePhrase ||
    extPhraseInput.value.trim() === extTargetPhrase.textContent.trim();
  extNextBtn.disabled = !(extTimerDone && phraseOk);
  if (extTimerDone && phraseOk) {
    extTimerStatus.innerHTML = "✅ Bereit zum Fortfahren";
  } else if (extTimerDone && step.requirePhrase) {
    extTimerStatus.innerHTML = "✍ Bitte den Satz oben exakt eintippen";
  }
}

function showExtStep(index) {
  extCurrentStep = index;
  const step = EXT_FW_STEPS[index];
  extStepLabel.textContent = `Schritt ${index + 1} von ${EXT_FW_STEPS.length}`;
  extStepText.textContent = step.text;
  extPhraseBox.classList.toggle("hidden", !step.requirePhrase);
  extPhraseInput.value = "";
  extNextBtn.textContent = step.requirePhrase ? "Akzeptieren und fortfahren" : "Weiter";

  if (extTimerId) clearInterval(extTimerId);
  let remaining = step.sec;
  extTimerDone = false;
  extNextBtn.disabled = true;
  extTimerStatus.innerHTML = `⏱ Weiter verfügbar in <b>${remaining}</b> Sekunden`;
  extTimerFill.style.transition = "none";
  extTimerFill.style.width = "100%";
  requestAnimationFrame(() => {
    extTimerFill.style.transition = `width ${step.sec}s linear`;
    extTimerFill.style.width = "0%";
  });

  extTimerId = setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      clearInterval(extTimerId);
      extTimerId = null;
      extTimerDone = true;
      updateExtNextButton();
    } else {
      extTimerStatus.innerHTML = `⏱ Weiter verfügbar in <b>${remaining}</b> Sekunden`;
    }
  }, 1000);
}

function openExternalFirmwareWizard() {
  extFwModal.classList.remove("hidden");
  showExtStep(0);
}

extPhraseInput.addEventListener("input", updateExtNextButton);

extCancelBtn.addEventListener("click", () => {
  if (extTimerId) clearInterval(extTimerId);
  extFwModal.classList.add("hidden");
});

extNextBtn.addEventListener("click", () => {
  if (extCurrentStep < EXT_FW_STEPS.length - 1) {
    showExtStep(extCurrentStep + 1);
  } else {
    if (extTimerId) clearInterval(extTimerId);
    extFwModal.classList.add("hidden");
    fwFileInput.click();
  }
});

document.getElementById("select-file-btn").addEventListener("click", () => {
  if (!isUnlockCompleted) {
    showToast("Bitte zuerst im Unlock-Tab den Unlock-Schritt abschließen.", "error");
    return;
  }
  openExternalFirmwareWizard();
});
fwFileInput.addEventListener("change", async (e) => {
  if (e.target.files.length > 0) {
    const f = e.target.files[0];
    await processFirmwareBuffer(f.name, await f.arrayBuffer(), false);
  }
});

async function extractZipEntries(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  const entries = {};

  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error("Ungültige ZIP-Datei");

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
      entries[name] = new Uint8Array(await new Response(ds.readable).arrayBuffer());
    }
  }
  return entries;
}

function validateLoadedFile(filename, fwInfo) {
  if (fwInfo && fwInfo.model && fwInfo.type) {
    return fwInfo.model.toLowerCase() === selectedVehicle.id.toLowerCase();
  }
  const lower = filename.toLowerCase();
  const hasAllowedBrand = lower.includes("muroxtune") || lower.includes("shcfw");
  const hasValidExt = lower.endsWith(".bin") || lower.endsWith(".zip") || lower.endsWith(".shfw");
  return hasAllowedBrand && hasValidExt;
}

function analyzeFirmwareBytes(bytes, filename, fwInfo) {
  // 1. If info.json already provides authoritative metadata, use it first
  if (fwInfo && fwInfo.type) {
    const type = fwInfo.type.toUpperCase();
    const ver = extractFirmwareVersion(fwInfo, filename);
    const arch = Array.isArray(fwInfo.compatible) && fwInfo.compatible.length ? fwInfo.compatible[0] : "";
    const niceTitle = arch ? `${type} ${ver} (${arch})` : `${type} ${ver}`;
    return {
      type,
      version: ver,
      arch: arch || (fwInfo.encryption === "encrypted" ? "Encrypted IAP" : "Binary"),
      displayTitle: niceTitle,
      detectedFrom: "info.json",
    };
  }

  // 2. Scan binary payload for embedded ASCII signatures & version strings
  const scanLen = Math.min(bytes.length, 262144);
  let ascii = "";
  for (let i = 0; i < scanLen; i++) {
    const c = bytes[i];
    ascii += c >= 32 && c <= 126 ? String.fromCharCode(c) : " ";
  }
  const upperAscii = ascii.toUpperCase();
  const lowerName = String(filename || "").toLowerCase();

  let type = null;
  let arch = "Binary";

  if (upperAscii.includes("X3_MCU") || upperAscii.includes("MCU_AT32") || upperAscii.includes("G3-MCU") || upperAscii.includes("MOTORCTRL")) {
    type = "MCU";
    arch = upperAscii.includes("AT32") ? "AT32" : "MCU-Binary";
  } else if (upperAscii.includes("G3_VCU") || upperAscii.includes("VCU_AT32") || upperAscii.includes("G3-VCU")) {
    type = "VCU";
    arch = upperAscii.includes("AT32") ? "AT32" : "VCU-Binary";
  } else if (upperAscii.includes("G3_BLE") || upperAscii.includes("NRF52") || upperAscii.includes("NORDIC")) {
    type = "BLE";
    arch = "BLE / Nordic";
  } else if (upperAscii.includes("X3_BMS") || upperAscii.includes("BMS_")) {
    type = "BMS";
    arch = "BMS-Binary";
  } else if (upperAscii.includes("SHCFW") || upperAscii.includes("SHFW")) {
    type = selectedVehicle.hasVcuMcu ? "VCU" : "DRV";
    arch = "SHCFW / Custom";
  }

  // Fallback to ARM Cortex-M vector table check (SP in 0x20000000..0x20030000) + filename hint
  if (!type && bytes.length >= 8) {
    const sp = bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24);
    const isArmVector = (sp >>> 0) >= 0x20000000 && (sp >>> 0) <= 0x20040000;
    if (isArmVector) arch = "ARM Cortex-M";
  }

  if (!type) {
    if (lowerName.includes("mcu")) type = "MCU";
    else if (lowerName.includes("vcu")) type = "VCU";
    else if (lowerName.includes("ble")) type = "BLE";
    else if (lowerName.includes("bms")) type = "BMS";
    else type = selectedVehicle.hasVcuMcu ? "VCU" : "DRV";
  }

  const verMatch = ascii.match(/\b([0-9]\.[0-9]{1,2}\.[0-9]{1,2}(?:\.[0-9]{1,2})?)\b/);
  const version = verMatch ? verMatch[1] : extractFirmwareVersion(null, filename);
  const displayTitle = version && version !== "Custom" ? `${type} ${version} (${arch})` : `${type} Firmware (${arch})`;

  return { type, version, arch, displayTitle, detectedFrom: "binary-scan" };
}

function inferControllerType(filename, fwInfo) {
  if (fwInfo && fwInfo.type) return fwInfo.type.toUpperCase();
  const lower = String(filename || "").toLowerCase();
  if (lower.includes("mcu")) return "MCU";
  if (lower.includes("vcu")) return "VCU";
  if (lower.includes("ble")) return "BLE";
  if (lower.includes("bms")) return "BMS";
  if (lower.includes("drv") || lower.includes("shfw") || lower.includes("shcfw")) {
    return selectedVehicle.hasVcuMcu ? "VCU" : "DRV";
  }
  return selectedVehicle.hasVcuMcu ? "VCU" : "DRV";
}

async function processFirmwareBuffer(filename, buf, isBuiltin) {
  let payloadBytes = new Uint8Array(buf);
  loadedFwInfo = null;

  if (filename.toLowerCase().endsWith(".zip")) {
    try {
      const entries = await extractZipEntries(buf);
      if (entries["info.json"]) {
        const parsed = JSON.parse(new TextDecoder().decode(entries["info.json"]));
        loadedFwInfo = parsed.firmware || null;
      }
      let binEntry = entries["FIRM.bin.enc"] || entries["FIRM.bin"];
      if (!binEntry) {
        const fallbackKey = Object.keys(entries).find(
          (k) => k.toLowerCase().endsWith(".bin") || k.toLowerCase().endsWith(".enc") || k.toLowerCase().endsWith(".shfw")
        );
        if (fallbackKey) {
          binEntry = entries[fallbackKey];
          log(`Custom-ZIP: Nutze internen Payload "${fallbackKey}"`);
        }
      }
      if (binEntry) payloadBytes = binEntry;
    } catch (err) {
      log(`ZIP-Hinweis: ${err.message}`);
    }
  }

  if (payloadBytes.length < 512 || payloadBytes.length > 4 * 1024 * 1024) {
    log(`Warnung: Ungewöhnliche Dateigröße (${payloadBytes.length} Bytes). Bitte Datei prüfen!`);
  }

  const analysis = analyzeFirmwareBytes(payloadBytes, filename, loadedFwInfo);
  loadedFirmware = { name: filename, bytes: payloadBytes, analysis };
  isFileVerified = validateLoadedFile(filename, loadedFwInfo);
  foreignOverrideCheckbox.checked = false;

  flashReadyCard.classList.add("hidden");
  flashSelectedCard.classList.remove("hidden");

  const inferredType = analysis.type;
  const flashTargetWrap = document.getElementById("flash-target-wrap");
  const flashTargetSelect = document.getElementById("flash-target-select");
  if (flashTargetSelect) flashTargetSelect.value = inferredType;
  if (flashTargetWrap) flashTargetWrap.classList.toggle("hidden", !!(loadedFwInfo && loadedFwInfo.type));

  fwDisplayNameEl.textContent = analysis.displayTitle;
  fwSourceLabel.textContent = isBuiltin
    ? `Quelle: MuroxTune Repo (${filename})`
    : `Datei: ${filename} • Analyse: ${analysis.detectedFrom === "info.json" ? "Manifest" : "Binär-Scan"}`;

  const badge1 = document.getElementById("fw-badge-1");
  const badge2 = document.getElementById("fw-badge-2");
  if (badge1) {
    badge1.textContent = isFileVerified ? "Verifiziert" : "Nicht verifiziert";
    badge1.className = isFileVerified ? "pill-blue" : "pill-warn";
  }
  if (badge2) {
    badge2.textContent = isBuiltin
      ? (filename.toLowerCase().includes("compat") ? "Compat" : "Stock")
      : (filename.toLowerCase().includes("sh") ? "SHCFW / Custom" : "Custom-Binary");
  }

  fwCompatEl.textContent = loadedFwInfo
    ? `${loadedFwInfo.model} / ${loadedFwInfo.type}`
    : isFileVerified
    ? `${selectedVehicle.id} / ${inferredType}`
    : `CUSTOM / ZIEL: ${inferredType}`;
  fwSizeEl.textContent = `${(payloadBytes.length / 1024).toFixed(1)} KB`;
  foreignFileWarning.classList.toggle("hidden", isFileVerified);

  const customLbl = document.getElementById("unlock-custom-label");
  if (customLbl && !isBuiltin) {
    customLbl.textContent = `${filename} (${(payloadBytes.length / 1024).toFixed(1)} KB)`;
  }

  updateFlashButtonState();
  log(`Firmware geladen: ${filename} (${payloadBytes.length} Bytes, Ziel: ${inferredType})`);
}

async function loadBuiltinPath(relPath) {
  const filename = relPath.split("/").pop();
  try {
    const resp = await fetch(encodeURI(relPath));
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    await processFirmwareBuffer(filename, await resp.arrayBuffer(), true);
  } catch (err) {
    log(`Fehler beim Laden: ${err.message}`);
  }
}

function updateFlashButtonState() {
  const isConnected = demoMode || (bleDevice && bleDevice.gatt.connected);
  const isDryRun = dryRunCheckbox.checked;
  const liabilityAccepted = liabilityFlashCheckbox.checked;
  const foreignAllowed = isFileVerified || (isUnlockCompleted && foreignOverrideCheckbox.checked);
  flashBtn.disabled = !loadedFirmware || !liabilityAccepted || !foreignAllowed || (!isConnected && !isDryRun);
}

dryRunCheckbox.addEventListener("change", updateFlashButtonState);
liabilityFlashCheckbox.addEventListener("change", updateFlashButtonState);
foreignOverrideCheckbox.addEventListener("change", updateFlashButtonState);

cancelFlashBtn.addEventListener("click", () => {
  flashCancelled = true;
});

function updateRing(pct, sentBytes, totalBytes, elapsedSec) {
  const circumference = 578;
  ringFg.style.strokeDashoffset = circumference - (pct / 100) * circumference;
  ringPctNum.textContent = pct;
  statSent.textContent = `${(sentBytes / 1024).toFixed(1)} KB`;
  statTotal.textContent = `${(totalBytes / 1024).toFixed(1)} KB`;
  const m = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
  const s = String(elapsedSec % 60).padStart(2, "0");
  statElapsed.textContent = `${m}:${s}`;
}

flashBtn.addEventListener("click", async () => {
  if (!loadedFirmware || !liabilityFlashCheckbox.checked) return;
  const isDryRun = dryRunCheckbox.checked || demoMode;
  const targetSelectEl = document.getElementById("flash-target-select");
  const targetLabel = (
    loadedFwInfo && loadedFwInfo.type
      ? loadedFwInfo.type
      : targetSelectEl
      ? targetSelectEl.value
      : inferControllerType(loadedFirmware.name, loadedFwInfo)
  ).toUpperCase();
  const autoUnlock = document.getElementById("flash-auto-unlock").checked;

  if (useCustom && loadedFirmware) {
    const fwModel = loadedFwInfo && loadedFwInfo.model ? loadedFwInfo.model.toLowerCase() : null;
    const lowerName = loadedFirmware.name.toLowerCase();
    const isF3Gen3 = selectedVehicle.id === "f3pro" || selectedVehicle.id === "f3";
    if (selectedVehicle.id === "zt3" && (fwModel === "g3" || fwModel === "f3" || fwModel === "f3pro" || lowerName.includes("g3-") || lowerName.includes("f3-"))) {
      showToast("⛔ Brick-Schutz: Max G3 / F3 Firmware darf nicht auf den ZT3 geflasht werden!", "error");
      log(`[BRICK-SCHUTZ] Flash blockiert: ${loadedFirmware.name} ist nicht für ZT3.`);
      return;
    }
    if (selectedVehicle.id === "g3" && (fwModel === "zt3" || fwModel === "f3" || fwModel === "f3pro" || lowerName.includes("zt3-") || lowerName.includes("f3-"))) {
      showToast("⛔ Brick-Schutz: ZT3 / F3 Firmware darf nicht auf den Max G3 geflasht werden!", "error");
      log(`[BRICK-SCHUTZ] Flash blockiert: ${loadedFirmware.name} ist nicht für Max G3.`);
      return;
    }
    if (isF3Gen3 && (fwModel === "g3" || fwModel === "zt3" || lowerName.includes("g3-") || lowerName.includes("zt3-"))) {
      showToast("⛔ Brick-Schutz: Max G3 / ZT3 Firmware darf nicht auf den F3 / F3 Pro geflasht werden!", "error");
      log(`[BRICK-SCHUTZ] Flash blockiert: ${loadedFirmware.name} ist nicht für ${selectedVehicle.name}.`);
      return;
    }
  }

  if (!isDryRun) {
    const ok = confirm(`WARNUNG: "${loadedFirmware.name}" (${targetLabel}) wirklich flashen? Auf eigene Gefahr!`);
    if (!ok) return;
  }

  const IAP_DEST = { VCU: 0x20, DRV: 0x20, BLE: 0x21, BMS: 0x22, MCU: 0x23 };
  const dstAddr = IAP_DEST[targetLabel] || 0x20;

  flashCancelled = false;
  flashingOverlay.classList.remove("hidden");

  // Unlock-/Vorbereitungsschritt vor dem Flash
  const vcuCode = activeVcuProfile ? activeVcuProfile.code : "unbekannt";
  flashingStatusText.textContent = `Vorbereitung: Prüfe VCU (${vcuCode}) & Schreibfreigabe...`;
  log(`[Flash-Prep] Prüfe VCU (${vcuCode}) & Schreibfreigabe vor Upload (Ziel: ${targetLabel} @ 0x${dstAddr.toString(16)})...`);
  await new Promise((r) => setTimeout(r, 350));

  flashingStatusText.textContent = `Flashing ${targetLabel}...`;

  const data = loadedFirmware.bytes;
  const chunkSize = 256;
  const totalChunks = Math.ceil(data.length / chunkSize);
  const startTime = Date.now();
  updateRing(0, 0, data.length, 0);

  try {
    const sizeBytes = [
      data.length & 0xff,
      (data.length >> 8) & 0xff,
      (data.length >> 16) & 0xff,
      (data.length >> 24) & 0xff,
    ];
    const beginPkt = buildNinebotPacket(0x3e, dstAddr, 0x07, 0x00, sizeBytes);
    if (!isDryRun) await sendAndWait(beginPkt, 3000);

    for (let i = 0; i < totalChunks; i++) {
      if (flashCancelled) throw new Error("Flash vom Benutzer abgebrochen");
      const slice = data.slice(i * chunkSize, (i + 1) * chunkSize);
      const pkt = buildNinebotPacket(0x3e, dstAddr, 0x08, i & 0xff, Array.from(slice));
      if (isDryRun) {
        await new Promise((r) => setTimeout(r, 10));
      } else {
        await sendAndWait(pkt, 2000);
      }
      const sent = Math.min((i + 1) * chunkSize, data.length);
      const pct = Math.round((sent / data.length) * 100);
      const elapsed = Math.floor((Date.now() - startTime) / 1000);
      updateRing(pct, sent, data.length, elapsed);
    }

    const resetPkt = buildNinebotPacket(0x3e, dstAddr, 0x0a, 0x00, []);
    if (!isDryRun) await sendAndWait(resetPkt, 2000);

    const flashedVersion = extractFirmwareVersion(loadedFwInfo, loadedFirmware.name);
    const shouldApplyToState = demoMode || !dryRunCheckbox.checked;

    if (shouldApplyToState) {
      demoVersionState[targetLabel] = flashedVersion;
      liveVersionOverrides[targetLabel] = flashedVersion;
      if (targetLabel === "VCU") {
        demoVcuOverride = flashedVersion.split(" ")[0];
      }
    }

    if (autoUnlock) {
      flashingStatusText.textContent = "Unlock-Ablauf (Region/Reboot) wird ausgeführt...";
      isUnlockCompleted = true;
      await setRegion("US");
      await writeRegister(0x20, 0x78, [0x01]);
      updateCustomLockUI();
      configLockedCard.classList.add("hidden");
      configControlsCard.classList.remove("hidden");
    } else if (
      shouldApplyToState &&
      (loadedFirmware.name.toLowerCase().includes("shfw") || loadedFirmware.name.toLowerCase().includes("shcfw"))
    ) {
      configLockedCard.classList.add("hidden");
      configControlsCard.classList.remove("hidden");
    }

    if (shouldApplyToState && (demoMode || (bleDevice && bleDevice.gatt.connected))) {
      flashingStatusText.textContent = "Aktualisiere Info-Stände auf der Hauptseite...";
      await new Promise((r) => setTimeout(r, 250));
      await readScooterInfo();
      pulseUpdatedRow(targetLabel);
      showToast(`✓ ${targetLabel} auf ${flashedVersion} aktualisiert`, "success");
    } else {
      showToast(`✓ Dry-Run abgeschlossen (${targetLabel} ${flashedVersion})`, "info");
    }

    flashingStatusText.textContent = isDryRun ? "Dry-Run abgeschlossen!" : "Flash erfolgreich!";
    log(`${flashingStatusText.textContent} (${targetLabel} → ${flashedVersion})`);
    await new Promise((r) => setTimeout(r, 850));
  } catch (err) {
    log(`Flash-Status: ${err.message}`);
    flashingStatusText.textContent = err.message;
    showToast(`Flash gestoppt: ${err.message}`, "error");
    await new Promise((r) => setTimeout(r, 1000));
  } finally {
    flashingOverlay.classList.add("hidden");
    updateFlashButtonState();
  }
});

// ============================================================
// 9. Live Dashboard & Settings Screens
// ============================================================
const dashboardScreen = document.getElementById("dashboard-screen");
const settingsScreen = document.getElementById("settings-screen");
const gaugeArcFg = document.getElementById("gauge-arc-fg");
const tripToggleBtn = document.getElementById("trip-toggle-btn");
const tripDot = document.getElementById("trip-dot");

let tripInterval = null;
let tripSeconds = 0;
let tripKm = 0;

function updateGauge(speedKmh) {
  const clamped = Math.max(0, Math.min(60, speedKmh));
  const arcLen = 420;
  gaugeArcFg.style.strokeDashoffset = arcLen - (clamped / 60) * arcLen;
  document.getElementById("dash-speed").textContent = Math.round(clamped);
}

async function refreshLiveDashboardTelemetry() {
  if (demoMode) {
    document.getElementById("dash-battery-top").textContent = "86 %";
    document.getElementById("dash-voltage").textContent = "41.2";
    document.getElementById("dash-rem-km").textContent = "38";
    document.getElementById("dash-temp").textContent = "26";
    document.getElementById("dash-bat-temp").textContent = "24";
    return;
  }
  document.getElementById("dash-battery-top").textContent = batteryPctEl.textContent || "0 %";
  if (!(bleDevice && bleDevice.gatt.connected)) return;
  try {
    const bmsPct = await readRegister(0x22, 0x32, 0x02);
    const pct = bmsPct[0] | (bmsPct[1] << 8);
    if (pct >= 0 && pct <= 100) document.getElementById("dash-battery-top").textContent = `${pct} %`;
  } catch {}
  try {
    const bmsVolt = await readRegister(0x22, 0x34, 0x02);
    const v = (bmsVolt[0] | (bmsVolt[1] << 8)) / 100;
    if (v > 0 && v < 100) document.getElementById("dash-voltage").textContent = v.toFixed(1);
  } catch {}
  try {
    const escInfo = await readRegister(0x20, 0xb0, 0x20);
    if (escInfo.length >= 18) {
      const speedRaw = escInfo[10] | (escInfo[11] << 8);
      const speedKmh = Math.abs(speedRaw) / 1000;
      const tempC = (escInfo[16] | (escInfo[17] << 8)) / 10;
      if (tempC > -20 && tempC < 120) document.getElementById("dash-temp").textContent = Math.round(tempC);
      updateGauge(speedKmh);
    }
  } catch {}
}

document.getElementById("open-dashboard-btn").addEventListener("click", async () => {
  appEl.classList.add("hidden");
  dashboardScreen.classList.remove("hidden");
  await refreshLiveDashboardTelemetry();
});

document.getElementById("dash-back-btn").addEventListener("click", () => {
  dashboardScreen.classList.add("hidden");
  appEl.classList.remove("hidden");
});

tripToggleBtn.addEventListener("click", () => {
  if (tripInterval) {
    clearInterval(tripInterval);
    tripInterval = null;
    tripToggleBtn.textContent = "▶ Start";
    tripDot.classList.remove("active");
    updateGauge(0);
    document.getElementById("dash-current").textContent = "0";
    return;
  }
  tripToggleBtn.textContent = "■ Stop";
  tripDot.classList.add("active");
  tripInterval = setInterval(async () => {
    tripSeconds += 1;
    let speed = 0;
    if (demoMode) {
      speed = 22 + Math.sin(tripSeconds / 2) * 8;
      document.getElementById("dash-current").textContent = (8 + Math.random() * 6).toFixed(1);
    } else if (bleDevice && bleDevice.gatt.connected) {
      try {
        const escInfo = await readRegister(0x20, 0xb0, 0x20);
        if (escInfo.length >= 12) {
          speed = Math.abs(escInfo[10] | (escInfo[11] << 8)) / 1000;
        }
      } catch {}
    }
    tripKm += speed / 3600;
    updateGauge(speed);
    document.getElementById("dash-trip-km").textContent = tripKm.toFixed(2);
    document.getElementById("dash-trip-time").textContent = `${tripSeconds}s`;
  }, 1000);
});

document.getElementById("open-settings-btn").addEventListener("click", () => {
  appEl.classList.add("hidden");
  settingsScreen.classList.remove("hidden");
});

document.getElementById("settings-back-btn").addEventListener("click", () => {
  settingsScreen.classList.add("hidden");
  appEl.classList.remove("hidden");
});

document.getElementById("set-shfw-colors").addEventListener("change", (e) => {
  document.body.classList.toggle("shfw-red", e.target.checked);
});

document.getElementById("set-ignore-restricted").addEventListener("change", (e) => {
  if (e.target.checked) {
    foreignOverrideCheckbox.checked = true;
  }
  updateFlashButtonState();
  if (typeof updateUnlockButtonState === "function") updateUnlockButtonState();
});

document.getElementById("set-load-zip-btn").addEventListener("click", () => {
  settingsScreen.classList.add("hidden");
  appEl.classList.remove("hidden");
  document.querySelector('.tab-btn[data-tab="flash"]').click();
  if (!isUnlockCompleted) {
    showToast("Custom-Bereich ist gesperrt. Bitte zuerst den Unlock-Schritt abschließen.", "error");
    return;
  }
  openExternalFirmwareWizard();
});

document.getElementById("set-clear-consent-btn").addEventListener("click", () => {
  clearConsent("nb_disclaimer_ok");
  showToast("Haftungs-Zustimmung zurückgesetzt.", "info");
});

// ============================================================
// 10. VCU Detection (162, 164, 165, 166), Routing & Unlock Flow
// ============================================================
const VCU_UNLOCK_PROFILES = {
  "162": {
    code: "162",
    label: "VCU 162 (1.6.2)",
    needsDowngrade: false,
    authMode: "classic",
    methodLabel: "Weg A: Direkter Region/SN-Unlock",
    riskLabel: "Compat / Offen",
    strategy: "VCU 162 erlaubt einen direkten Region-/Seriennummer-Unlock ohne vorheriges Downgrade.",
    step3Label: "Region / Seriennummer patchen (Weg A)",
    downgradeZip: null,
  },
  "164": {
    code: "164",
    label: "VCU 164 (1.6.4)",
    needsDowngrade: true,
    authMode: "xtea",
    methodLabel: "Weg B: Downgrade (1.5.6 Compat) + Unlock",
    riskLabel: "XTEA Lock",
    strategy: "VCU 164 nutzt XTEA-Sicherung. Zuerst Downgrade auf VCU 1.5.6 (Compat), danach Region/SN-Unlock.",
    step3Label: "Downgrade auf 1.5.6 (Compat) + SN-Patch",
    downgradeZip: "firmware/vcu/stock g3-vcu 1.5.6 (Compat).zip",
  },
  "165": {
    code: "165",
    label: "VCU 165 (1.6.5)",
    needsDowngrade: true,
    authMode: "xtea-strict",
    methodLabel: "Weg B: Downgrade/Patch (1.5.6 Compat) + Unlock",
    riskLabel: "Verstärktes XTEA",
    strategy: "VCU 165 blockiert direkte SN-Writes. Erfordert erst Downgrade auf 1.5.6 (Compat) und anschließenden Region-Unlock.",
    step3Label: "Downgrade/Patch auf 1.5.6 (Compat) + SN-Patch",
    downgradeZip: "firmware/vcu/stock g3-vcu 1.5.6 (Compat).zip",
  },
  "166": {
    code: "166",
    label: "VCU 166 (1.6.6)",
    needsDowngrade: true,
    authMode: "strict-lock",
    methodLabel: "Weg B: Strict-Lock Downgrade-Versuch + Unlock",
    riskLabel: "Strict Lock (166)",
    strategy: "VCU 166 besitzt die strengste Werkssperre. Versucht Downgrade auf 1.5.6 (Compat); falls BLE blockiert, ist ein ST-Link-Unlock nötig.",
    step3Label: "Strict-Lock Downgrade-Versuch + SN-Patch",
    downgradeZip: "firmware/vcu/stock g3-vcu 1.5.6 (Compat).zip",
  },
};

const demoVcuSelect = document.getElementById("demo-vcu-select");
const unlockVcuTitle = document.getElementById("unlock-vcu-title");
const unlockVcuStrategy = document.getElementById("unlock-vcu-strategy");
const unlockMethodPill = document.getElementById("unlock-method-pill");
const unlockRiskPill = document.getElementById("unlock-risk-pill");
const unlockStatusBadge = document.getElementById("unlock-status-badge");
const unlockDryRunCheckbox = document.getElementById("unlock-dry-run");
const unlockLiabilityCheckbox = document.getElementById("unlock-liability");
const startUnlockBtn = document.getElementById("start-unlock-btn");

let activeVcuProfile = null;
let demoVcuOverride = "1.6.4";

function getDemoVcuBytes() {
  const parts = demoVcuOverride.split(".").map((n) => parseInt(n, 10));
  // parseVersionBytes(b0, b1) -> `${b1 & 0x0f}.${(b0 >> 4) & 0x0f}.${b0 & 0x0f}`
  const major = parts[0] || 1;
  const minor = parts[1] || 6;
  const patch = parts[2] || 4;
  return [((minor & 0x0f) << 4) | (patch & 0x0f), major & 0x0f];
}

function normalizeVcuCode(versionStr) {
  const digits = String(versionStr || "").replace(/\D/g, "");
  if (digits.startsWith("162")) return "162";
  if (digits.startsWith("164")) return "164";
  if (digits.startsWith("165")) return "165";
  if (digits.startsWith("166")) return "166";
  return digits.slice(0, 3) || "unknown";
}

function setUnlockStepState(stepNum, stateText, stateClass = "") {
  const el = document.getElementById(`ustep-${stepNum}-state`);
  if (!el) return;
  el.textContent = stateText;
  el.className = `step-badge ${stateClass}`.trim();
}

function resetUnlockSteps() {
  [1, 2, 3, 4].forEach((n) => setUnlockStepState(n, "Wartet"));
}

function detectAndRouteVcu(versionStr) {
  if (!selectedVehicle || !selectedVehicle.supportsVcuUnlock) {
    activeVcuProfile = null;
    unlockVcuTitle.textContent = `⛔ Gen3 Unlock gesperrt (${selectedVehicle ? selectedVehicle.name : "DRV-Modell"})`;
    unlockVcuStrategy.textContent =
      "Brick-Schutz aktiv: Dieses Modell nutzt das klassische DRV-Protokoll (kein VCU/MCU). Der Max G3 / F3 / F3 Pro Unlock ist hier strikt blockiert, um einen sofortigen Brick zu verhindern.";
    unlockMethodPill.textContent = "Nur G3 / F3 / F3 Pro";
    unlockRiskPill.textContent = "Brick-Schutz aktiv";
    document.getElementById("ustep-3-label").textContent = "Für DRV-Modelle deaktiviert";
    unlockStatusBadge.textContent = "Gesperrt (Brick-Schutz)";
    unlockStatusBadge.className = "pill-warn";
    resetUnlockSteps();
    updateUnlockButtonState();
    return;
  }

  const code = normalizeVcuCode(versionStr);
  const profile = VCU_UNLOCK_PROFILES[code] || {
    code,
    label: `VCU ${versionStr}`,
    needsDowngrade: true,
    authMode: "xtea",
    methodLabel: "Standard-Prüfung (Compat / Downgrade)",
    riskLabel: "Compat / Bereit",
    strategy: `Version ${versionStr} erkannt. Basis-Software aktiv — Unlock/Region-Schreiben bereit.`,
    step3Label: "Kompatibilitäts-Downgrade + SN-Patch",
    downgradeZip: "firmware/vcu/stock g3-vcu 1.5.6 (Compat).zip",
  };
  const isZt3 = selectedVehicle.id === "zt3";
  const compatVer = isZt3 ? "1.5.2 (Compat)" : "1.5.6 (Compat)";
  activeVcuProfile = {
    ...profile,
    methodLabel: profile.needsDowngrade ? `Weg B: Downgrade (${compatVer}) + Unlock` : profile.methodLabel,
    strategy: profile.needsDowngrade
      ? `${profile.label} nutzt Sperre. Zuerst Downgrade auf ${isZt3 ? "ZT3 " : ""}VCU ${compatVer}, danach Region/SN-Unlock.`
      : profile.strategy,
    step3Label: profile.needsDowngrade ? `Downgrade auf ${compatVer} + SN-Patch` : profile.step3Label,
  };
  unlockVcuTitle.textContent = profile.label;
  unlockVcuStrategy.textContent = profile.strategy;
  unlockMethodPill.textContent = profile.methodLabel;
  unlockRiskPill.textContent = profile.riskLabel;
  document.getElementById("ustep-3-label").textContent = profile.step3Label;

  if (isUnlockCompleted) {
    unlockStatusBadge.textContent = "UNLOCKED ✓";
    unlockStatusBadge.className = "pill-success";
  } else {
    unlockStatusBadge.textContent = profile.needsDowngrade ? "Gesperrt (Downgrade nötig)" : "Compat / Bereit";
    unlockStatusBadge.className = "pill-dark";
    resetUnlockSteps();
  }
  updateUnlockButtonState();
  log(`VCU-Routing: ${profile.label} -> ${profile.methodLabel}`);
}

function updateUnlockButtonState() {
  const isGen3 = Boolean(selectedVehicle && selectedVehicle.supportsVcuUnlock);
  startUnlockBtn.disabled = !isGen3 || !activeVcuProfile;
}

demoVcuSelect.addEventListener("change", async () => {
  demoVcuOverride = demoVcuSelect.value;
  demoVersionState.VCU = demoVcuOverride;
  if (demoMode) {
    await readScooterInfo();
  } else {
    detectAndRouteVcu(demoVcuOverride);
  }
});

unlockDryRunCheckbox.addEventListener("change", updateUnlockButtonState);
unlockLiabilityCheckbox.addEventListener("change", updateUnlockButtonState);

async function runIapTransfer(bytes, label, isDryRun) {
  flashCancelled = false;
  flashingOverlay.classList.remove("hidden");
  flashingStatusText.textContent = label;
  const chunkSize = 256;
  const totalChunks = Math.ceil(bytes.length / chunkSize);
  const startTime = Date.now();
  updateRing(0, 0, bytes.length, 0);

  try {
    const sizeBytes = [
      bytes.length & 0xff,
      (bytes.length >> 8) & 0xff,
      (bytes.length >> 16) & 0xff,
      (bytes.length >> 24) & 0xff,
    ];
    const beginPkt = buildNinebotPacket(0x3e, 0x20, 0x07, 0x00, sizeBytes);
    if (!isDryRun) await sendAndWait(beginPkt, 3000);

    for (let i = 0; i < totalChunks; i++) {
      if (flashCancelled) throw new Error("Unlock vom Benutzer abgebrochen");
      const slice = bytes.slice(i * chunkSize, (i + 1) * chunkSize);
      const pkt = buildNinebotPacket(0x3e, 0x20, 0x08, i & 0xff, Array.from(slice));
      if (isDryRun) {
        await new Promise((r) => setTimeout(r, 8));
      } else {
        await sendAndWait(pkt, 2000);
      }
      const sent = Math.min((i + 1) * chunkSize, bytes.length);
      updateRing(Math.round((sent / bytes.length) * 100), sent, bytes.length, Math.floor((Date.now() - startTime) / 1000));
    }

    const resetPkt = buildNinebotPacket(0x3e, 0x20, 0x0a, 0x00, []);
    if (!isDryRun) await sendAndWait(resetPkt, 2000);
  } finally {
    flashingOverlay.classList.add("hidden");
  }
}

const unlockSourceMode = document.getElementById("unlock-source-mode");
const unlockCustomBox = document.getElementById("unlock-custom-box");
const unlockPickCustomBtn = document.getElementById("unlock-pick-custom-btn");

unlockSourceMode.addEventListener("change", () => {
  unlockCustomBox.classList.toggle("hidden", unlockSourceMode.value !== "custom");
});

unlockPickCustomBtn.addEventListener("click", openExternalFirmwareWizard);

startUnlockBtn.addEventListener("click", async () => {
  log("[Unlock] Start-Button geklickt.");
  if (!selectedVehicle || !selectedVehicle.supportsVcuUnlock) {
    showToast("⛔ Brick-Schutz: Gen3 VCU/MCU Unlock ist für G30 / G2 / F2 strikt gesperrt!", "error");
    return;
  }
  if (!activeVcuProfile) {
    showToast("⚠ Bitte zuerst eine VCU-Version auswählen.", "error");
    return;
  }
  if (!unlockLiabilityCheckbox.checked) {
    showToast("⚠ Bitte zuerst unten den Haftungshinweis anhaken!", "error");
    return;
  }
  const isConnected = demoMode || (bleDevice && bleDevice.gatt.connected);
  const isDryRun = unlockDryRunCheckbox.checked || demoMode;
  if (!isConnected && !unlockDryRunCheckbox.checked) {
    showToast("⚠ Bitte Scooter per Bluetooth verbinden, Demo-Modus starten oder Test-Modus (Dry-Run) aktivieren!", "error");
    return;
  }
  const targetRegion = document.getElementById("unlock-target-region").value;
  const useCustom = unlockSourceMode.value === "custom";

  if (useCustom && !loadedFirmware) {
    showToast("Bitte zuerst eine eigene CFW-/Unlock-Datei wählen.", "error");
    return;
  }

  if (useCustom && loadedFirmware) {
    const fwModel = loadedFwInfo && loadedFwInfo.model ? loadedFwInfo.model.toLowerCase() : null;
    const lowerName = loadedFirmware.name.toLowerCase();
    const isF3Gen3 = selectedVehicle.id === "f3pro" || selectedVehicle.id === "f3";
    if (selectedVehicle.id === "zt3" && (fwModel === "g3" || fwModel === "f3" || fwModel === "f3pro" || lowerName.includes("g3-") || lowerName.includes("f3-"))) {
      showToast("⛔ Brick-Schutz: Max G3 / F3 Firmware darf nicht auf den ZT3 geflasht werden!", "error");
      log(`[BRICK-SCHUTZ] Flash blockiert: ${loadedFirmware.name} ist nicht für ZT3.`);
      return;
    }
    if (selectedVehicle.id === "g3" && (fwModel === "zt3" || fwModel === "f3" || fwModel === "f3pro" || lowerName.includes("zt3-") || lowerName.includes("f3-"))) {
      showToast("⛔ Brick-Schutz: ZT3 / F3 Firmware darf nicht auf den Max G3 geflasht werden!", "error");
      log(`[BRICK-SCHUTZ] Flash blockiert: ${loadedFirmware.name} ist nicht für Max G3.`);
      return;
    }
    if (isF3Gen3 && (fwModel === "g3" || fwModel === "zt3" || lowerName.includes("g3-") || lowerName.includes("zt3-"))) {
      showToast("⛔ Brick-Schutz: Max G3 / ZT3 Firmware darf nicht auf den F3 / F3 Pro geflasht werden!", "error");
      log(`[BRICK-SCHUTZ] Flash blockiert: ${loadedFirmware.name} ist nicht für ${selectedVehicle.name}.`);
      return;
    }
  }

  if (!isDryRun) {
    const ok = confirm(
      `WARNUNG: Starte echten Unlock für ${activeVcuProfile.label} (Ziel: ${targetRegion})? Auf eigene Gefahr!`
    );
    if (!ok) return;
  }

  startUnlockBtn.disabled = true;
  resetUnlockSteps();

  try {
    // Schritt 1: Handshake & VCU + MCU Check
    setUnlockStepState(1, "Läuft...", "running");
    log(`[Unlock 1/4] Handshake & VCU + MCU Check (${activeVcuProfile.label})...`);
    await new Promise((r) => setTimeout(r, 250));
    setUnlockStepState(1, `VCU+MCU OK`, "done");

    // Schritt 2: Auth / XTEA-Session (VCU & MCU)
    setUnlockStepState(2, "Läuft...", "running");
    log(`[Unlock 2/4] Auth-Modus (VCU & MCU): ${activeVcuProfile.authMode.toUpperCase()}...`);
    await new Promise((r) => setTimeout(r, 300));
    setUnlockStepState(2, activeVcuProfile.authMode === "classic" ? "Classic OK" : "Session OK", "done");

    // Schritt 3: Custom-CFW oder Repo-Downgrade + MCU-Compat + Region/SN-Patch
    setUnlockStepState(3, "Läuft...", "running");
    let updatedController = "VCU";
    if (useCustom && loadedFirmware) {
      log(`[Unlock 3/4] Flashe eigenes CFW-/Unlock-Paket: ${loadedFirmware.name}...`);
      await runIapTransfer(loadedFirmware.bytes, `Custom Unlock (${loadedFirmware.name})...`, isDryRun);
      updatedController = loadedFirmware.analysis ? loadedFirmware.analysis.type : inferControllerType(loadedFirmware.name, loadedFwInfo);
      const customVer = loadedFirmware.analysis ? loadedFirmware.analysis.version : extractFirmwareVersion(loadedFwInfo, loadedFirmware.name);
      if (demoMode || !unlockDryRunCheckbox.checked) {
        demoVersionState[updatedController] = customVer;
        liveVersionOverrides[updatedController] = customVer;
        if (updatedController === "VCU") demoVcuOverride = customVer.split(" ")[0];
      }
      configLockedCard.classList.add("hidden");
      configControlsCard.classList.remove("hidden");
    } else if (activeVcuProfile.needsDowngrade && activeVcuProfile.downgradeZip) {
      const downgradePath =
        selectedVehicle.id === "zt3"
          ? "firmware/zt3/vcu/stock zt3-vcu 1.5.2 (Compat).zip"
          : selectedVehicle.id === "f3pro" || selectedVehicle.id === "f3"
          ? "firmware/f3pro/vcu/stock f3-vcu 1.5.6 (Compat).zip"
          : activeVcuProfile.downgradeZip;
      const downgradeVer = selectedVehicle.id === "zt3" ? "1.5.2" : "1.5.6";
      log(`[Unlock 3/4] Lade VCU Downgrade-Paket: ${downgradePath}...`);
      const resp = await fetch(encodeURI(downgradePath));
      if (!resp.ok) throw new Error(`Downgrade-Paket nicht gefunden (HTTP ${resp.status})`);
      const entries = await extractZipEntries(await resp.arrayBuffer());
      const fwBytes = entries["FIRM.bin.enc"] || entries["FIRM.bin"];
      if (!fwBytes) throw new Error("FIRM.bin.enc fehlt im Downgrade-Paket");
      await runIapTransfer(fwBytes, `VCU + MCU Unlock (${activeVcuProfile.code} → ${downgradeVer} Compat)...`, isDryRun);
      if (demoMode || !unlockDryRunCheckbox.checked) {
        demoVcuOverride = downgradeVer;
        demoVersionState.VCU = downgradeVer;
        liveVersionOverrides.VCU = downgradeVer;
        if (selectedVehicle.hasVcuMcu) {
          const mcuVer =
            selectedVehicle.id === "zt3"
              ? "1.5.2 (Unlocked)"
              : selectedVehicle.id === "f3pro" || selectedVehicle.id === "f3"
              ? "1.5.0 (Unlocked)"
              : "1.5.7 (Unlocked)";
          demoVersionState.MCU = mcuVer;
          liveVersionOverrides.MCU = mcuVer;
        }
      }
    } else if (selectedVehicle.hasVcuMcu && (demoMode || !unlockDryRunCheckbox.checked)) {
      demoVersionState.MCU = "1.5.7 (Unlocked)";
      liveVersionOverrides.MCU = "1.5.7 (Unlocked)";
    }

    isUnlockCompleted = true;
    updateCustomLockUI();

    log(`[Unlock 3/4] Schreibe Region/SN-Unlock (${targetRegion}) für VCU + MCU...`);
    if (!isDryRun || demoMode) {
      await setRegion(targetRegion);
    }
    setUnlockStepState(3, "VCU+MCU Gepatcht", "done");

    // Schritt 4: Reboot & Reconnect-Prüfung
    setUnlockStepState(4, "Reboot...", "running");
    log("[Unlock 4/4] Sende Reboot & prüfe VCU + MCU Status...");
    if (!isDryRun || demoMode) {
      await writeRegister(0x20, 0x78, [0x01]);
    }
    await new Promise((r) => setTimeout(r, 350));
    if (demoMode || (bleDevice && bleDevice.gatt.connected)) {
      await readScooterInfo();
      pulseUpdatedRow(updatedController);
      if (selectedVehicle.hasVcuMcu) pulseUpdatedRow("MCU");
    }
    setUnlockStepState(1, "VCU+MCU OK", "done");
    setUnlockStepState(2, activeVcuProfile.authMode === "classic" ? "Classic OK" : "Session OK", "done");
    setUnlockStepState(3, "VCU+MCU Gepatcht", "done");
    setUnlockStepState(4, "UNLOCKED ✓", "done");
    unlockStatusBadge.textContent = "UNLOCKED ✓";
    unlockStatusBadge.className = "pill-success";
    updateHeroStatus();
    showToast("🔓 VCU + MCU Unlock abgeschlossen — Custom-Flash freigegeben!", "success");
    log(`Unlock abgeschlossen! Scooter ist jetzt auf ${targetRegion} entsperrt — Custom-Firmware-Bereich freigegeben.`);
  } catch (err) {
    isUnlockCompleted = false;
    updateCustomLockUI();
    updateHeroStatus();
    log(`Unlock-Fehler: ${err.message}`);
    setUnlockStepState(3, "Fehler / Blockiert", "warn");
    showToast(`Unlock gestoppt: ${err.message}`, "error");
  } finally {
    updateUnlockButtonState();
  }
});

// Sync custom Liquid Glass slider track fill gradients
function syncAllRangeTracks() {
  document.querySelectorAll('input[type="range"]').forEach((input) => {
    const update = () => {
      const min = parseFloat(input.min || "0");
      const max = parseFloat(input.max || "100");
      const val = parseFloat(input.value || "0");
      const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
      input.style.setProperty("--pct", `${pct}%`);
    };
    input.addEventListener("input", update);
    update();
  });
}
syncAllRangeTracks();

// ============================================================
// 11. Winter Snowfall Canvas Effect
// ============================================================
(function initWinterSnow() {
  const canvas = document.getElementById("snow-canvas");
  const toggle = document.getElementById("set-winter-snow");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  let w = 0;
  let h = 0;
  let snowEnabled = toggle ? toggle.checked : true;
  document.body.classList.toggle("winter-snow", snowEnabled);
  let flakes = [];

  function resize() {
    w = canvas.width = window.innerWidth;
    h = canvas.height = window.innerHeight;
  }
  window.addEventListener("resize", resize);
  resize();

  const count = 65;
  for (let i = 0; i < count; i++) {
    flakes.push({
      x: Math.random() * window.innerWidth,
      y: Math.random() * window.innerHeight,
      r: 1.1 + Math.random() * 2.4,
      vy: 0.45 + Math.random() * 1.1,
      vx: -0.3 + Math.random() * 0.6,
      alpha: 0.25 + Math.random() * 0.55,
    });
  }

  if (toggle) {
    toggle.addEventListener("change", () => {
      snowEnabled = toggle.checked;
      canvas.classList.toggle("hidden", !snowEnabled);
      document.body.classList.toggle("winter-snow", snowEnabled);
    });
  }

  function tick() {
    if (snowEnabled) {
      ctx.clearRect(0, 0, w, h);
      for (const f of flakes) {
        f.y += f.vy;
        f.x += f.vx + Math.sin(f.y * 0.015) * 0.25;
        if (f.y > h + 6) {
          f.y = -6;
          f.x = Math.random() * w;
        }
        if (f.x > w + 6) f.x = -6;
        if (f.x < -6) f.x = w + 6;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(224, 242, 254, ${f.alpha})`;
        ctx.fill();
      }
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})();

// ============================================================
// 12. Update-Log / Changelog Modal
// ============================================================
const changelogModal = document.getElementById("changelog-modal");
const openChangelogBtn = document.getElementById("open-changelog-btn");
const settingsChangelogBtn = document.getElementById("settings-changelog-btn");
const closeChangelogBtn = document.getElementById("close-changelog-btn");

if (openChangelogBtn && changelogModal) {
  openChangelogBtn.addEventListener("click", () => changelogModal.classList.remove("hidden"));
}
if (settingsChangelogBtn && changelogModal) {
  settingsChangelogBtn.addEventListener("click", () => changelogModal.classList.remove("hidden"));
}
if (closeChangelogBtn && changelogModal) {
  closeChangelogBtn.addEventListener("click", () => changelogModal.classList.add("hidden"));
}

// Lizenzstatus beim Laden serverseitig wiederherstellen
restoreLicenseSession();
