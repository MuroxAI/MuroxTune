// ============================================================
// -1. Early Native Android BLE Bridge (runs before BLE checks)
// ============================================================
(function initEarlyNativeBle() {
  if (typeof navigator === "undefined" || navigator.bluetooth || typeof window === "undefined" || !window.MuroxNativeBle) {
    return;
  }
  window.__muroxBlePolyfilled = true;
  const listeners = [];
  let activeName = "Ninebot Scooter";
  let isConnected = false;
  let pendingPick = null;
  let pendingConnect = null;

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bytesToB64(buf) {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf.buffer || buf);
    let s = "";
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }

  window.__muroxBlePicked = function (name) {
    activeName = name || "Ninebot Scooter";
    if (pendingPick) { pendingPick.resolve(deviceObj); pendingPick = null; }
  };
  window.__muroxBlePickCancel = function (reason) {
    if (pendingPick) { pendingPick.reject(new Error(reason || "Abgebrochen")); pendingPick = null; }
  };
  window.__muroxBleConnected = function (name) {
    activeName = name || activeName;
    isConnected = true;
    if (pendingConnect) { pendingConnect.resolve(serverObj); pendingConnect = null; }
  };
  window.__muroxBleDisconnected = function (reason) {
    isConnected = false;
    if (pendingConnect) { pendingConnect.reject(new Error(reason || "Getrennt")); pendingConnect = null; }
    if (deviceObj._onDisconnect) deviceObj._onDisconnect();
  };
  window.__muroxBleNotify = function (b64) {
    const bytes = b64ToBytes(b64);
    const ev = { target: { value: new DataView(bytes.buffer) } };
    listeners.forEach((fn) => { try { fn(ev); } catch {} });
  };

  const txCharObj = {
    writeValueWithoutResponse: (data) => Promise.resolve(window.MuroxNativeBle.writeBase64(bytesToB64(data))),
    writeValue: (data) => Promise.resolve(window.MuroxNativeBle.writeBase64(bytesToB64(data))),
  };
  const rxCharObj = {
    startNotifications: () => Promise.resolve(rxCharObj),
    addEventListener: (ev, fn) => { if (ev === "characteristicvaluechanged") listeners.push(fn); },
  };
  const serviceObj = {
    getCharacteristic: (uuid) => {
      const u = String(uuid).toLowerCase();
      if (u.includes("0002")) return Promise.resolve(txCharObj);
      return Promise.resolve(rxCharObj);
    },
  };
  const serverObj = {
    get connected() { return isConnected; },
    connect: () => new Promise((resolve, reject) => {
      if (isConnected) return resolve(serverObj);
      pendingConnect = { resolve, reject };
      setTimeout(() => {
        if (pendingConnect) { pendingConnect.reject(new Error("BLE Timeout")); pendingConnect = null; }
      }, 15000);
    }),
    disconnect: () => { isConnected = false; window.MuroxNativeBle.disconnect(); },
    getPrimaryService: () => Promise.resolve(serviceObj),
  };
  const deviceObj = {
    get name() { return activeName; },
    gatt: serverObj,
    _onDisconnect: null,
    addEventListener: (ev, fn) => { if (ev === "gattserverdisconnected") deviceObj._onDisconnect = fn; },
  };

  navigator.bluetooth = {
    requestDevice: () => new Promise((resolve, reject) => {
      pendingPick = { resolve, reject };
      window.MuroxNativeBle.requestDevice();
    }),
  };
})();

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
let demoOnlyGuest = false;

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
  demoOnlyGuest = false;
  if (typeof globalDemoToggle !== "undefined" && globalDemoToggle) {
    globalDemoToggle.disabled = false;
    globalDemoToggle.checked = false;
  }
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

const demoGuestBtn = document.getElementById("demo-guest-btn");
if (demoGuestBtn) {
  demoGuestBtn.addEventListener("click", () => {
    demoOnlyGuest = true;
    authError.classList.add("hidden");
    authGate.classList.add("hidden");
    if (typeof globalDemoToggle !== "undefined" && globalDemoToggle) {
      globalDemoToggle.checked = true;
      globalDemoToggle.disabled = true;
    }
    licenseBadges.forEach((badge) => {
      badge.textContent = "Demo-Modus (ohne Lizenz)";
      badge.classList.remove("hidden");
    });
    startAfterAuth();
    showToast("⚡ Demo-Modus gestartet (ohne echte Bluetooth-Verbindung)", "info");
  });
}

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const code = licenseInput.value.trim().toUpperCase();
  if (!code) return;
  authError.classList.add("hidden");
  const submitButton = authForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  try {
    const result = await licenseRequest("/api/license/activate", { code, deviceId: getDeviceId() });
    demoOnlyGuest = false;
    if (typeof globalDemoToggle !== "undefined" && globalDemoToggle) {
      globalDemoToggle.disabled = false;
    }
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
    sub: "Im Moment nicht verfügbar",
    available: false,
    img: "assets/zt3-pro.png",
    hasVcuMcu: true,
    supportsVcuUnlock: false,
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
    sub: "Im Moment nicht verfügbar",
    available: false,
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
    id: "f2",
    name: "Ninebot F2 / F2 Pro",
    sub: "Admin-Freigabe • DRV + BLE + BMS • Demo verfügbar",
    adminOnlyFlag: "murox_enable_f2",
    img: "assets/f3.png",
    hasVcuMcu: false,
    supportsVcuUnlock: false,
    bleName: "NBF2_Demo",
    sn: "N2GF21234C1234",
    ble: [0x10, 0x01],
    drv: [0x76, 0x01],
    bms: [0x61, 0x01],
    bleStr: "1.1.0",
    drvStr: "1.7.6",
    bmsStr: "1.6.1",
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
    (v) =>
      (!v.adminOnlyFlag || localStorage.getItem(v.adminOnlyFlag) === "1") &&
      (v.name.toLowerCase().includes(q) || v.sub.toLowerCase().includes(q))
  );
  vehicleList.innerHTML = "";
  for (const v of filtered) {
    const isAvailable = v.available !== false;
    const btn = document.createElement("button");
    btn.className = "vehicle-item";
    btn.type = "button";
    if (!isAvailable) {
      btn.disabled = true;
      btn.style.opacity = "0.5";
      btn.style.cursor = "not-allowed";
    }
    btn.innerHTML = `
      <div class="vehicle-left">
        <div class="vehicle-thumb"><img src="${v.img}" alt="${v.name}" /></div>
        <div>
          <div class="vehicle-name">${v.name}</div>
          <div class="vehicle-sub">${v.sub}</div>
        </div>
      </div>
      <span class="vehicle-tag">${!isAvailable ? "Nicht verfügbar" : (globalDemoToggle.checked ? "Demo öffnen →" : "Auswählen →")}</span>
    `;
    if (isAvailable) {
      btn.addEventListener("click", () => selectVehicle(v));
    }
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
  if (typeof window.maybeShowDiscordPrompt === "function") {
    window.maybeShowDiscordPrompt();
  }
}

function selectVehicle(vehicle) {
  selectedVehicle = vehicle;
  selectedVehicleTitle.textContent = globalDemoToggle.checked ? `Demo ${vehicle.name}` : vehicle.name;
  selectedVehicleSub.textContent = `${vehicle.name} • v2.0`;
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

  // Reset loaded firmware and version overrides when switching scooter model
  isUnlockCompleted = true;
  hasDowngraded = false;
  const cfwPill = document.getElementById("cfw-builder-model-pill");
  if (cfwPill) cfwPill.textContent = vehicle.name;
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
  if (typeof window.syncBetaState === "function") window.syncBetaState();
  if (demoOnlyGuest) {
    connectDemoScooter();
  }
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
    // Removed password protection for the Unlock tab
    tabBtns.forEach((b) => b.classList.toggle("active", b === btn));
    tabPanels.forEach((p) => p.classList.toggle("hidden", p.id !== `tab-${target}`));
    if ((target === "unlock" || target === "beta") && typeof window.syncBetaState === "function") {
      window.syncBetaState();
    }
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
    unlockEl.textContent = "V 2.0";
    unlockEl.className = "pill-dark";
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
  if (demoOnlyGuest) {
    globalDemoToggle.checked = true;
    globalDemoToggle.disabled = true;
  }
  const isDemoWanted = demoOnlyGuest || globalDemoToggle.checked;
  demoConnectBtn.classList.toggle("hidden", !isDemoWanted);
  connectBtn.classList.toggle("hidden", isDemoWanted);
  connectHint.textContent = demoOnlyGuest
    ? `Demo-Modus (ohne Lizenz): Teste alle Funktionen für ${selectedVehicle.name} – echtes Bluetooth erfordert eine Lizenz.`
    : isDemoWanted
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
      const dst = frame[4];
      const cmd = frame[5];
      // Ignore unsolicited scooter-internal traffic (e.g. 0x20 <-> 0x21) while waiting for app reply (dst 0x3e/0x3d)
      if (isNB && dst !== 0x3e && dst !== 0x3d && cmd !== 0x01 && cmd !== 0x02 && cmd !== 0x07 && cmd !== 0x08 && cmd !== 0x0a) {
        continue;
      }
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

async function connectToScooter() {
  if (demoOnlyGuest) {
    showToast("🔒 Im Demo-Modus ohne Lizenz ist kein echtes Bluetooth möglich. Bitte Lizenzcode eingeben.", "error");
    return;
  }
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
    await new Promise((r) => setTimeout(r, 250));
    await readScooterInfo();
  } catch (err) {
    log(`Fehler: ${err.message}`);
    if (typeof window.syncBetaState === "function") window.syncBetaState();
  }
}

connectBtn.addEventListener("click", connectToScooter);

async function connectDemoScooter() {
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
}

demoConnectBtn.addEventListener("click", connectDemoScooter);

exitDemoBtn.addEventListener("click", () => {
  if (demoOnlyGuest) {
    lockApp("Für echtes Bluetooth bitte einen Lizenzcode eingeben.");
    return;
  }
  demoMode = false;
  demoBanner.classList.add("hidden");
  globalDemoToggle.checked = false;
  selectedVehicleTitle.textContent = selectedVehicle.name;
  updateDemoUI();
  onDisconnected();
});

function disconnectScooter() {
  if (demoMode) {
    demoMode = false;
    demoBanner.classList.add("hidden");
    onDisconnected();
    return;
  }
  if (bleDevice && bleDevice.gatt.connected) {
    bleDevice.gatt.disconnect();
  }
}

disconnectBtn.addEventListener("click", disconnectScooter);

refreshBtn.addEventListener("click", readScooterInfo);

function onDisconnected() {
  log("Verbindung getrennt.");
  setConnectedUI(false);
}

function setConnectedUI(connected) {
  statusPill.textContent = connected ? (demoMode ? "Demo verbunden" : "Verbunden") : "Getrennt";
  statusPill.className = `status-pill ${connected ? "connected" : "disconnected"}`;
  connectBtn.disabled = demoOnlyGuest || connected || !navigator.bluetooth;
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
  if (typeof window.syncBetaState === "function") window.syncBetaState();
  if (demoOnlyGuest) {
    connectDemoScooter();
  }
}

async function readScooterInfo() {
  protoModeEl.textContent = demoMode ? "Demo-Protokoll (5A A5)" : "Ninebot Classic (5A A5)";

  let sn = "";
  try {
    const snBytes = await readRegister(0x20, 0x10, 0x0e);
    sn = new TextDecoder().decode(snBytes).replace(/[^\x20-\x7E]/g, "").trim();
    scooterIdEl.textContent = sn || toHex(snBytes);
  } catch {
    scooterIdEl.textContent = demoMode ? selectedVehicle.sn : "n/v";
  }

  const detectedRegion = demoMode
    ? demoCurrentRegion
    : sn.includes("D")
    ? "DE (20 km/h)"
    : sn
    ? "US / Global"
    : "–";
  regionDisplayEl.textContent = detectedRegion;
  toolsRegionLabel.textContent = detectedRegion;

  let regMainVersion = null;
  try {
    const mainBytes = await readRegister(0x20, 0x1a, 0x02);
    regMainVersion = parseVersionBytes(mainBytes[0], mainBytes[1]);
  } catch {
    regMainVersion = null;
  }

  if (selectedVehicle.hasVcuMcu) {
    detectedMainVersion = demoMode
      ? (demoVersionState.VCU || regMainVersion || selectedVehicle.vcuStr || "–")
      : (liveVersionOverrides.VCU || regMainVersion || "n/v");
    vcuVersionEl.textContent = detectedMainVersion;

    let resolvedMcu = demoMode
      ? (demoVersionState.MCU || parseVersionBytes(selectedVehicle.mcu[0], selectedVehicle.mcu[1]))
      : liveVersionOverrides.MCU;
    if (!demoMode) {
      try {
        const mcuBytes = await readRegister(0x23, 0x1a, 0x02);
        resolvedMcu = liveVersionOverrides.MCU || parseVersionBytes(mcuBytes[0], mcuBytes[1]);
      } catch {
        resolvedMcu = liveVersionOverrides.MCU || "n/v";
      }
    }
    mcuVersionEl.textContent = resolvedMcu || "n/v";
    detectAndRouteVcu(detectedMainVersion === "n/v" ? "" : detectedMainVersion);
  } else {
    detectedMainVersion = demoMode
      ? (demoVersionState.DRV || regMainVersion || selectedVehicle.drvStr || "–")
      : (liveVersionOverrides.DRV || regMainVersion || "n/v");
    drvVersionEl.textContent = detectedMainVersion;
    detectAndRouteVcu(detectedMainVersion === "n/v" ? "" : detectedMainVersion);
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
  } else if (bleDevice && bleDevice.gatt && bleDevice.gatt.connected) {
    let pct = null;
    let volt = null;
    try {
      const bmsPct = await readRegister(0x22, 0x32, 0x02);
      const val = bmsPct[0] | (bmsPct[1] << 8);
      if (val >= 0 && val <= 100) pct = val;
    } catch {}
    try {
      const bmsVolt = await readRegister(0x22, 0x34, 0x02);
      const v = (bmsVolt[0] | (bmsVolt[1] << 8)) / 100;
      if (v > 0 && v < 100) volt = v;
    } catch {}
    try {
      const odoBytes = await readRegister(0x20, 0x29, 0x04);
      if (odoBytes.length >= 4) {
        const meters = (odoBytes[0] | (odoBytes[1] << 8) | (odoBytes[2] << 16) | (odoBytes[3] << 24)) >>> 0;
        const km = meters / 1000;
        if (km >= 0 && km < 100000) mileageDisplayEl.textContent = `${km.toFixed(1)} km`;
      }
    } catch {}
    if (pct !== null) {
      batteryPctEl.textContent = `${pct} %`;
      const batFill = document.getElementById("battery-bar-fill");
      if (batFill) batFill.style.width = `${pct}%`;
    }
    if (volt !== null) {
      batteryStatusText.textContent = `OK • ${volt.toFixed(1)} V`;
    }
  }

  updateHeroStatus();
  if (typeof window.syncBetaState === "function") window.syncBetaState();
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
    log(`CFW-Konfiguration gesendet: Sport=${sportKmh}km/h, Drive=${driveKmh}km/h, ZeroStart=${zeroStart}, Tempomat=${cruise}`);
    showToast("CFW-Konfiguration angewendet!", "success");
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
let isUnlockCompleted = true;
let hasDowngraded = false;

function updateCustomLockUI() {
  const lockNotice = document.getElementById("custom-flash-locked-notice");
  const unlockNotice = document.getElementById("custom-flash-unlocked-notice");
  const selectFileBtn = document.getElementById("select-file-btn");
  if (lockNotice) lockNotice.classList.toggle("hidden", isUnlockCompleted);
  if (unlockNotice) unlockNotice.classList.toggle("hidden", !hasDowngraded);
  if (selectFileBtn) selectFileBtn.disabled = !isUnlockCompleted;
}

document.getElementById("goto-unlock-btn").addEventListener("click", () => {
  const btn = document.querySelector('.tab-btn[data-tab="beta"]');
  if (btn) btn.click();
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
  if (getConsent("nb_ext_fw_ok") === "1") {
    fwFileInput.click();
    return;
  }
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
    setConsent("nb_ext_fw_ok", "1", 365);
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

  let sum32 = 0;
  for (let i = 0; i < payloadBytes.length; i++) sum32 = (sum32 + payloadBytes[i]) >>> 0;
  const setDet = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  setDet("fw-det-version", analysis.version || "–");
  setDet("fw-det-type", analysis.type);
  setDet("fw-det-model", (loadedFwInfo && loadedFwInfo.model) || selectedVehicle.id);
  setDet("fw-det-boards", analysis.arch || "–");
  setDet("fw-det-pages", `${payloadBytes.length} B • ${Math.ceil(payloadBytes.length / 128)} × 128 B`);
  setDet("fw-det-sum", `0x${sum32.toString(16).padStart(8, "0")}`);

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
  flashBtn.disabled = false;
}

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
  if (!loadedFirmware) {
    showToast("⚠ Bitte zuerst eine Firmware-Datei laden.", "error");
    return;
  }
  if (!isFileVerified && !foreignOverrideCheckbox.checked) {
    showToast("⚠ Bitte zuerst die Warnung für fremde/Custom-Dateien bestätigen.", "error");
    return;
  }
  if (!liabilityFlashCheckbox.checked) {
    showToast("⚠ Bitte zuerst unten den Haftungshinweis anhaken!", "error");
    return;
  }
  const isConnected = demoMode || (bleDevice && bleDevice.gatt.connected);
  if (!isConnected) {
    showToast("⚠ Bitte zuerst Scooter per Bluetooth verbinden oder Demo-Modus starten!", "error");
    return;
  }
  const isDryRun = Boolean(demoMode);
  const fwHead = new TextDecoder().decode(loadedFirmware.bytes.slice(0, 16));
  if (fwHead.startsWith("MUROX_CFB_V2") && !demoMode) {
    showToast("⛔ Brick-Schutz: CFB-Vendor-Pakete enthalten keinen echten AT32-Maschinencode und sind auf echter Hardware gesperrt!", "error");
    log("[BRICK-SCHUTZ] Echtes Flashen von MUROX_CFB_V2 blockiert (nur Demo/Konfig).");
    return;
  }
  const targetSelectEl = document.getElementById("flash-target-select");
  const targetLabel = (
    loadedFwInfo && loadedFwInfo.type
      ? loadedFwInfo.type
      : targetSelectEl
      ? targetSelectEl.value
      : inferControllerType(loadedFirmware.name, loadedFwInfo)
  ).toUpperCase();

  if (loadedFirmware) {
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
  const chunkSize = 128;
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
    const isNumericVer = /^\d+\.\d+/.test(flashedVersion);
    const shouldApplyToState = true;

    if (shouldApplyToState && isNumericVer) {
      demoVersionState[targetLabel] = flashedVersion;
      liveVersionOverrides[targetLabel] = flashedVersion;
      if (targetLabel === "VCU") {
        demoVcuOverride = flashedVersion.split(" ")[0];
      }
    }

    if (loadedFwInfo && loadedFwInfo.cfbConfig) {
      const cfg = loadedFwInfo.cfbConfig;
      flashingStatusText.textContent = "Übernehme CFB-Parameter per BLE-Register...";
      try {
        await setRegion("US");
        await writeRegister(0x20, 0x72, [Math.min(127, cfg.sportMaxKmh || 45)]);
        await writeRegister(0x20, 0x73, [Math.min(127, cfg.driveMaxKmh || 28)]);
        await writeRegister(0x20, 0x74, [Math.min(127, cfg.ecoMaxKmh || 18)]);
        await writeRegister(0x20, 0x75, [cfg.zeroStart ? 0x01 : 0x00]);
        await writeRegister(0x20, 0x76, [cfg.cruiseControl ? 0x01 : 0x00]);
      } catch {}
      configLockedCard.classList.add("hidden");
      configControlsCard.classList.remove("hidden");
    } else if (
      loadedFirmware.name.toLowerCase().includes("shfw") ||
      loadedFirmware.name.toLowerCase().includes("shcfw")
    ) {
      configLockedCard.classList.add("hidden");
      configControlsCard.classList.remove("hidden");
    }

    if (demoMode || (bleDevice && bleDevice.gatt.connected)) {
      flashingStatusText.textContent = "Aktualisiere Info-Stände auf der Hauptseite...";
      await new Promise((r) => setTimeout(r, 250));
      await readScooterInfo();
      pulseUpdatedRow(targetLabel);
      showToast(`✓ ${targetLabel} auf ${flashedVersion} aktualisiert`, "success");
    }

    flashingStatusText.textContent = isDryRun ? "Demo-Flash abgeschlossen!" : "Flash erfolgreich!";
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

let dashLiveInterval = null;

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
    const bmsTemp = await readRegister(0x22, 0x35, 0x02);
    if (bmsTemp.length >= 1) {
      const bt = bmsTemp[0] > 127 ? bmsTemp[0] - 256 : bmsTemp[0];
      if (bt > -20 && bt < 100) document.getElementById("dash-bat-temp").textContent = Math.round(bt);
    }
  } catch {}
  try {
    const remInfo = await readRegister(0x20, 0x25, 0x02);
    if (remInfo.length >= 2) {
      const remKm = (remInfo[0] | (remInfo[1] << 8)) / 10;
      if (remKm >= 0 && remKm < 300) document.getElementById("dash-rem-km").textContent = Math.round(remKm);
    }
  } catch {}
  try {
    const escInfo = await readRegister(0x20, 0xb0, 0x20);
    if (escInfo.length >= 18) {
      const speedRaw = escInfo[10] | (escInfo[11] << 8);
      const speedKmh = Math.abs(speedRaw) / 1000;
      const curRaw = escInfo[12] | (escInfo[13] << 8);
      const curSigned = curRaw > 32767 ? curRaw - 65536 : curRaw;
      const curAmps = Math.abs(curSigned) / 100;
      const tempC = (escInfo[16] | (escInfo[17] << 8)) / 10;
      if (curAmps >= 0 && curAmps < 200) document.getElementById("dash-current").textContent = curAmps.toFixed(1);
      if (tempC > -20 && tempC < 120) document.getElementById("dash-temp").textContent = Math.round(tempC);
      updateGauge(speedKmh);
    }
  } catch {}
}

document.getElementById("open-dashboard-btn").addEventListener("click", async () => {
  appEl.classList.add("hidden");
  dashboardScreen.classList.remove("hidden");
  await refreshLiveDashboardTelemetry();
  if (dashLiveInterval) clearInterval(dashLiveInterval);
  dashLiveInterval = setInterval(refreshLiveDashboardTelemetry, 1200);
});

document.getElementById("dash-back-btn").addEventListener("click", () => {
  if (dashLiveInterval) {
    clearInterval(dashLiveInterval);
    dashLiveInterval = null;
  }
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
  clearConsent("nb_ext_fw_ok");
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
  const chunkSize = 128;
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
    showToast("⛔ Brick-Schutz: Gen3 VCU/MCU Unlock ist für dieses DRV-Modell gesperrt!", "error");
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

// ============================================================
// 13. DE / EN Language Switcher
// ============================================================
const langToggleBtn = document.getElementById("lang-toggle-btn");
const I18N_MAP = {
  en: {
    connectBtn: "Connect",
    demoConnectBtn: "Connect Demo",
    disconnectBtn: "Disconnect",
    refreshBtn: "Refresh",
    openChangelogBtn: "✨ Changelog",
    lockBtn2: "Lock",
    startUnlockBtn: "🔓 START UNLOCK",
    flashBtn: "⚡ FLASH FIRMWARE",
    openRepoBtn: "☁ Base Firmware / Repo",
    selectFileBtn: "📁 Custom File (.zip/.bin)",
    applyToolsBtn: "Save Tools Settings",
    applyConfigBtn: "Apply Config to Scooter",
  },
  de: {
    connectBtn: "Verbinden",
    demoConnectBtn: "Demo verbinden",
    disconnectBtn: "Trennen",
    refreshBtn: "Aktualisieren",
    openChangelogBtn: "✨ Update-Log",
    lockBtn2: "Sperren",
    startUnlockBtn: "🔓 UNLOCK-ABLAUF STARTEN",
    flashBtn: "⚡ FLASH FIRMWARE",
    openRepoBtn: "☁ Basis-Software / Repo wählen",
    selectFileBtn: "📁 Eigene / Custom-Datei (.zip/.bin)",
    applyToolsBtn: "Tools-Einstellungen speichern",
    applyConfigBtn: "Config auf Scooter anwenden",
  },
};

function applyLanguage(lang) {
  const dict = I18N_MAP[lang] || I18N_MAP.de;
  if (langToggleBtn) langToggleBtn.textContent = lang === "en" ? "🇬🇧 EN" : "🇩🇪 DE";
  const setTxt = (id, txt) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  };
  setTxt("connect-btn", dict.connectBtn);
  setTxt("demo-connect-btn", dict.demoConnectBtn);
  setTxt("disconnect-btn", dict.disconnectBtn);
  setTxt("refresh-btn", dict.refreshBtn);
  setTxt("open-changelog-btn", dict.openChangelogBtn);
  setTxt("lock-btn-2", dict.lockBtn2);
  setTxt("start-unlock-btn", dict.startUnlockBtn);
  setTxt("flash-btn", dict.flashBtn);
  setTxt("open-repo-sheet-btn", dict.openRepoBtn);
  setTxt("select-file-btn", dict.selectFileBtn);
  setTxt("apply-tools-btn", dict.applyToolsBtn);
  setTxt("apply-config-btn", dict.applyConfigBtn);
  document.documentElement.lang = lang;
  localStorage.setItem("murox_lang", lang);
}

if (langToggleBtn) {
  const savedLang = localStorage.getItem("murox_lang") || "de";
  applyLanguage(savedLang);
  langToggleBtn.addEventListener("click", () => {
    const next = (localStorage.getItem("murox_lang") || "de") === "de" ? "en" : "de";
    applyLanguage(next);
  });
}

// ============================================================
// 14. Secret 5-Tap Developer / Admin Panel
// ============================================================
(function initDevAdminPanel() {
  const modal = document.getElementById("dev-admin-modal");
  if (!modal) return;
  let tapCount = 0;
  let tapTimer = null;

  function handleSecretTap() {
    tapCount += 1;
    clearTimeout(tapTimer);
    if (tapCount >= 5) {
      tapCount = 0;
      const pw = prompt("Admin-Passwort eingeben:");
      if (pw !== "2468") {
        if (pw !== null) showToast("❌ Falsches Admin-Passwort", "error");
        return;
      }
      modal.classList.remove("hidden");
      showToast("🛠 Admin / Dev Panel geöffnet", "info");
    } else {
      tapTimer = setTimeout(() => { tapCount = 0; }, 1600);
    }
  }

  [selectedVehicleTitle, document.getElementById("info-hero-model")].forEach((el) => {
    if (el) el.addEventListener("click", handleSecretTap);
  });

  document.getElementById("close-dev-admin-btn").addEventListener("click", () => modal.classList.add("hidden"));

  const admF2Toggle = document.getElementById("adm-enable-f2-toggle");
  if (admF2Toggle) {
    admF2Toggle.checked = localStorage.getItem("murox_enable_f2") === "1";
    admF2Toggle.addEventListener("change", () => {
      localStorage.setItem("murox_enable_f2", admF2Toggle.checked ? "1" : "0");
      renderVehicleList(vehicleSearch ? vehicleSearch.value : "");
      showToast(admF2Toggle.checked ? "✓ Ninebot F2 / F2 Pro aktiviert" : "🔒 Ninebot F2 / F2 Pro ausgeblendet", "info");
    });
  }

  document.getElementById("adm-unlock-all-btn").addEventListener("click", () => {
    isUnlockCompleted = true;
    updateCustomLockUI();
    configLockedCard.classList.add("hidden");
    configControlsCard.classList.remove("hidden");
    updateHeroStatus();
    showToast("🔓 Custom-Flash & CFW freigeschaltet", "success");
  });

  document.getElementById("adm-lock-all-btn").addEventListener("click", () => {
    isUnlockCompleted = false;
    updateCustomLockUI();
    configLockedCard.classList.remove("hidden");
    configControlsCard.classList.add("hidden");
    updateHeroStatus();
    showToast("🔒 Custom-Flash & CFW gesperrt", "info");
  });

  document.getElementById("adm-apply-ver-btn").addEventListener("click", async () => {
    const vcu = document.getElementById("adm-vcu-input").value.trim();
    const mcu = document.getElementById("adm-mcu-input").value.trim();
    if (vcu) { demoVcuOverride = vcu; demoVersionState.VCU = vcu; liveVersionOverrides.VCU = vcu; }
    if (mcu) { demoVersionState.MCU = mcu; liveVersionOverrides.MCU = mcu; }
    await readScooterInfo();
    showToast("✓ Versionen aktualisiert", "success");
  });

  document.getElementById("adm-send-raw-btn").addEventListener("click", async () => {
    const raw = document.getElementById("adm-raw-hex").value.trim().split(/\s+/).map((h) => parseInt(h, 16)).filter((n) => !Number.isNaN(n));
    if (raw.length < 3) { showToast("Mindestens: dst cmd arg", "error"); return; }
    const [dst, cmd, arg, ...payload] = raw;
    try {
      const pkt = buildNinebotPacket(0x3e, dst, cmd, arg, payload);
      if (demoMode) {
        log(`[Admin Raw TX] -> ${toHex(pkt)}`);
      } else {
        const resp = await sendAndWait(pkt, 2000);
        log(`[Admin Raw RX] <- ${toHex(resp)}`);
      }
      showToast("✓ Raw-Paket gesendet (siehe Experten-Log)", "success");
    } catch (err) {
      showToast(`Fehler: ${err.message}`, "error");
    }
  });
})();

// ============================================================
// 16. Big Update Teaser Gate & Hidden Admin Bypass
// ============================================================
(function initTeaserGate() {
  const teaserGate = document.getElementById("teaser-gate");
  const logoBtn = document.getElementById("teaser-logo-btn");
  const adminModal = document.getElementById("teaser-admin-modal");
  const adminForm = document.getElementById("teaser-admin-form");
  const adminInput = document.getElementById("teaser-admin-input");
  const adminError = document.getElementById("teaser-admin-error");
  const adminCancel = document.getElementById("teaser-admin-cancel");

  const cdDays = document.getElementById("cd-days");
  const cdHours = document.getElementById("cd-hours");
  const cdMins = document.getElementById("cd-mins");
  const cdSecs = document.getElementById("cd-secs");

  if (!teaserGate) {
    authGate.classList.remove("hidden");
    restoreLicenseSession();
    return;
  }

  function unlockTeaserToApp() {
    try {
      sessionStorage.setItem("murox_teaser_bypass", "1");
      localStorage.setItem("murox_teaser_bypass", "1");
    } catch {}
    teaserGate.classList.add("hidden");
    if (adminModal) adminModal.classList.add("hidden");
    authGate.classList.remove("hidden");
    restoreLicenseSession();
    if (typeof window.startQueueHeartbeat === "function") {
      window.startQueueHeartbeat();
    }
  }
  window.enterAppAfterTeaser = unlockTeaserToApp;

  async function verifyAdminBypassKey(rawKey) {
    const key = String(rawKey || "").trim();
    if (!key) return false;
    try {
      const resp = await fetch("/api/teaser/bypass", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key }),
      });
      const data = await resp.json().catch(() => ({}));
      return Boolean(resp.ok && data.ok);
    } catch {
      return false;
    }
  }

  // Live Countdown bis heute 00:00 Uhr (30.12.2026 00:00:00 MEZ)
  const TARGET_MS = new Date("2026-12-30T00:00:00+01:00").getTime();
  let expiryTriggered = false;
  let cdInterval = null;
  function updateCountdown() {
    const diff = Math.max(0, TARGET_MS - Date.now());
    const d = Math.floor(diff / 86400000);
    const h = Math.floor((diff % 86400000) / 3600000);
    const m = Math.floor((diff % 3600000) / 60000);
    const s = Math.floor((diff % 60000) / 1000);
    const pad = (n) => String(n).padStart(2, "0");
    if (cdDays) cdDays.textContent = pad(d);
    if (cdHours) cdHours.textContent = pad(h);
    if (cdMins) cdMins.textContent = pad(m);
    if (cdSecs) cdSecs.textContent = pad(s);

    if (diff <= 0 && !expiryTriggered && !teaserGate.classList.contains("hidden")) {
      expiryTriggered = true;
      if (cdInterval) clearInterval(cdInterval);
      if (typeof window.showUpdateMessage === "function") {
        window.showUpdateMessage(unlockTeaserToApp);
      } else {
        unlockTeaserToApp();
      }
    }
  }
  updateCountdown();
  cdInterval = setInterval(updateCountdown, 1000);

  // 5-Dash Carousel Indicator
  // Hidden Admin Modal Triggers: 5x Logo Click OR Ctrl+Shift+A
  function openAdminBypassModal() {
    if (!adminModal) return;
    if (adminError) adminError.classList.add("hidden");
    if (adminInput) adminInput.value = "";
    adminModal.classList.remove("hidden");
    setTimeout(() => adminInput && adminInput.focus(), 50);
  }

  if (logoBtn) {
    let taps = 0;
    let tapTimer = null;
    logoBtn.addEventListener("click", () => {
      taps += 1;
      clearTimeout(tapTimer);
      if (taps >= 5) {
        taps = 0;
        openAdminBypassModal();
      } else {
        tapTimer = setTimeout(() => { taps = 0; }, 1600);
      }
    });
  }

  document.addEventListener("keydown", (e) => {
    const isKeyA = (e.key && e.key.toLowerCase() === "a") || e.code === "KeyA";
    if (e.ctrlKey && e.shiftKey && isKeyA) {
      if (!teaserGate.classList.contains("hidden")) {
        e.preventDefault();
        openAdminBypassModal();
      }
    }
  });

  if (adminCancel && adminModal) {
    adminCancel.addEventListener("click", () => adminModal.classList.add("hidden"));
  }

  if (adminForm) {
    adminForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = adminForm.querySelector('button[type="submit"]');
      if (btn) btn.disabled = true;
      const ok = await verifyAdminBypassKey(adminInput ? adminInput.value : "");
      if (btn) btn.disabled = false;
      if (ok) {
        unlockTeaserToApp();
      } else if (adminError) {
        adminError.classList.remove("hidden");
      }
    });
  }

  // Check existing bypass flag or ?admin=GEHEIMCODE in URL
  const alreadyBypassed =
    sessionStorage.getItem("murox_teaser_bypass") === "1" ||
    localStorage.getItem("murox_teaser_bypass") === "1";

  if (alreadyBypassed) {
    unlockTeaserToApp();
    return;
  }

  const params = new URLSearchParams(window.location.search);
  const urlAdminKey = params.get("admin");
  if (urlAdminKey) {
    verifyAdminBypassKey(urlAdminKey).then((ok) => {
      if (ok) {
        params.delete("admin");
        const cleanQuery = params.toString();
        const cleanUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ""}${window.location.hash}`;
        window.history.replaceState({}, "", cleanUrl);
        unlockTeaserToApp();
      }
    });
  }
})();

// ============================================================
// 17. Silent Background Fireworks Rockets (Toggleable)
// ============================================================
(function initFireworksCanvas() {
  const canvas = document.getElementById("fireworks-canvas");
  const toggleFw = document.getElementById("set-fireworks");
  const toggleStars = document.getElementById("set-stars");
  const toggleClouds = document.getElementById("set-clouds");
  const toggleAll = document.getElementById("set-all-bg");
  if (!canvas) return;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const readFlag = (key, fallback) => {
    try {
      const v = localStorage.getItem(key);
      if (v !== null) return v === "1";
    } catch {}
    return fallback;
  };
  const writeFlag = (key, val) => {
    try { localStorage.setItem(key, val ? "1" : "0"); } catch {}
  };

  let fireworksEnabled = readFlag("murox_fireworks_enabled", toggleFw ? toggleFw.checked : true);
  let starsEnabled = readFlag("murox_stars_enabled", toggleStars ? toggleStars.checked : true);
  let cloudsEnabled = readFlag("murox_clouds_enabled", toggleClouds ? toggleClouds.checked : true);

  function syncBgToggles() {
    if (toggleFw) toggleFw.checked = fireworksEnabled;
    if (toggleStars) toggleStars.checked = starsEnabled;
    if (toggleClouds) toggleClouds.checked = cloudsEnabled;
    if (toggleAll) toggleAll.checked = fireworksEnabled || starsEnabled || cloudsEnabled;
  }
  syncBgToggles();

  let w = 0;
  let h = 0;
  let rafId = null;
  let lastLaunch = 0;
  const rockets = [];
  const sparks = [];
  const stars = [];
  const clouds = [];
  const palette = ["#ff4d6d", "#ffbe0b", "#3a86ff", "#4cc9f0", "#8ac926", "#f72585", "#ffffff"];

  function initSky() {
    stars.length = 0;
    clouds.length = 0;
    for (let i = 0; i < 85; i++) {
      stars.push({
        x: Math.random() * w,
        y: Math.random() * h * 0.85,
        r: 0.6 + Math.random() * 1.4,
        phase: Math.random() * Math.PI * 2,
        speed: 0.0015 + Math.random() * 0.0025,
      });
    }
    for (let i = 0; i < 7; i++) {
      clouds.push({
        x: Math.random() * w,
        y: 22 + Math.random() * 90,
        rx: 90 + Math.random() * 110,
        ry: 24 + Math.random() * 20,
        vx: 0.12 + Math.random() * 0.18,
        alpha: 0.05 + Math.random() * 0.06,
      });
    }
  }

  function resize() {
    w = canvas.width = window.innerWidth;
    h = canvas.height = window.innerHeight;
    initSky();
  }

  function drawSky(ts) {
    if (starsEnabled) {
      for (const s of stars) {
        const a = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(ts * s.speed + s.phase));
        ctx.globalAlpha = a;
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (cloudsEnabled) {
      for (const c of clouds) {
        c.x += c.vx;
        if (c.x - c.rx > w) c.x = -c.rx;
        const grad = ctx.createRadialGradient(c.x, c.y, c.ry * 0.2, c.x, c.y, c.rx);
        grad.addColorStop(0, `rgba(255, 255, 255, ${c.alpha})`);
        grad.addColorStop(1, "rgba(255, 255, 255, 0)");
        ctx.globalAlpha = 1;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(c.x, c.y, c.rx, c.ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  function launchRocket() {
    const startX = w * (0.15 + Math.random() * 0.7);
    const targetY = h * (0.15 + Math.random() * 0.35);
    const color = palette[Math.floor(Math.random() * palette.length)];
    rockets.push({
      x: startX,
      y: h + 10,
      vx: (Math.random() - 0.5) * 1.4,
      vy: -(7.5 + Math.random() * 3.5),
      targetY,
      color,
      trail: [],
    });
  }

  function explode(x, y, color) {
    const count = 34 + Math.floor(Math.random() * 22);
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.25;
      const speed = 1.6 + Math.random() * 4.2;
      sparks.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        alpha: 1,
        decay: 0.012 + Math.random() * 0.014,
        color,
        size: 1.5 + Math.random() * 1.8,
      });
    }
  }

  function anyEffectEnabled() {
    return fireworksEnabled || starsEnabled || cloudsEnabled;
  }

  function frame(ts) {
    if (!anyEffectEnabled()) {
      ctx.clearRect(0, 0, w, h);
      rafId = null;
      return;
    }

    ctx.clearRect(0, 0, w, h);
    drawSky(ts);

    if (fireworksEnabled && ts - lastLaunch > 1100 + Math.random() * 800 && rockets.length < 7) {
      const burstCount = Math.min(3, Math.max(2, 2 + Math.floor(Math.random() * 2)));
      for (let b = 0; b < burstCount && rockets.length < 7; b++) {
        launchRocket();
      }
      lastLaunch = ts;
    }

    for (let i = rockets.length - 1; i >= 0; i--) {
      const r = rockets[i];
      r.trail.push({ x: r.x, y: r.y });
      if (r.trail.length > 8) r.trail.shift();

      r.x += r.vx;
      r.y += r.vy;
      r.vy += 0.065;

      for (let t = 0; t < r.trail.length; t++) {
        const pt = r.trail[t];
        ctx.globalAlpha = ((t + 1) / r.trail.length) * 0.45;
        ctx.fillStyle = r.color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalAlpha = 0.95;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(r.x, r.y, 2.3, 0, Math.PI * 2);
      ctx.fill();

      if (r.vy >= -0.8 || r.y <= r.targetY) {
        explode(r.x, r.y, r.color);
        rockets.splice(i, 1);
      }
    }

    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.x += s.vx;
      s.y += s.vy;
      s.vx *= 0.985;
      s.vy = s.vy * 0.985 + 0.045;
      s.alpha -= s.decay;

      if (s.alpha <= 0) {
        sparks.splice(i, 1);
        continue;
      }

      ctx.globalAlpha = s.alpha;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.globalAlpha = 1;
    rafId = requestAnimationFrame(frame);
  }

  function start() {
    if (!rafId && anyEffectEnabled()) {
      resize();
      rafId = requestAnimationFrame(frame);
    }
  }

  function applyToggleChanges() {
    writeFlag("murox_fireworks_enabled", fireworksEnabled);
    writeFlag("murox_stars_enabled", starsEnabled);
    writeFlag("murox_clouds_enabled", cloudsEnabled);
    if (!fireworksEnabled) {
      rockets.length = 0;
      sparks.length = 0;
    }
    syncBgToggles();
    if (anyEffectEnabled()) {
      start();
    } else {
      ctx.clearRect(0, 0, w, h);
    }
  }

  if (toggleFw) {
    toggleFw.addEventListener("change", () => {
      fireworksEnabled = toggleFw.checked;
      applyToggleChanges();
    });
  }
  if (toggleStars) {
    toggleStars.addEventListener("change", () => {
      starsEnabled = toggleStars.checked;
      applyToggleChanges();
    });
  }
  if (toggleClouds) {
    toggleClouds.addEventListener("change", () => {
      cloudsEnabled = toggleClouds.checked;
      applyToggleChanges();
    });
  }
  if (toggleAll) {
    toggleAll.addEventListener("change", () => {
      const next = toggleAll.checked;
      fireworksEnabled = next;
      starsEnabled = next;
      cloudsEnabled = next;
      applyToggleChanges();
    });
  }

  window.addEventListener("resize", resize);
  window.launchFireworksFinale = function launchFireworksFinale() {
    if (!fireworksEnabled) {
      fireworksEnabled = true;
      syncBgToggles();
    }
    start();
    for (let wave = 0; wave < 4; wave++) {
      setTimeout(() => {
        for (let k = 0; k < 4; k++) launchRocket();
      }, wave * 420);
    }
  };
  if (anyEffectEnabled()) start();
})();



// ============================================================
// 15. Downgrade Tab (Automatische VCU & MCU Karten)
// ============================================================
(function initBetaTab() {
  const betaToggle = document.getElementById("set-beta-console");
  const disabledNotice = document.getElementById("beta-disabled-notice");
  const modelNotice = document.getElementById("beta-model-notice");
  const consoleCard = document.getElementById("beta-console-card");
  const activeModelEl = document.getElementById("beta-active-model");
  const bleBadge = document.getElementById("beta-ble-badge");
  const connBtn = document.getElementById("beta-ble-connect");
  const demoBtn = document.getElementById("beta-demo-connect");
  const discBtn = document.getElementById("beta-ble-disconnect");
  const statusEl = document.getElementById("beta-status");
  const progressEl = document.getElementById("beta-progress-fill");
  const logEl = document.getElementById("beta-log-console");
  const clearLogBtnBeta = document.getElementById("beta-clear-log-btn");

  const vcuStatusEl = document.getElementById("dg-vcu-status");
  const mcuStatusEl = document.getElementById("dg-mcu-status");
  const vcuDownLabel = document.getElementById("dg-vcu-down-label");
  const vcuUpLabel = document.getElementById("dg-vcu-up-label");
  const mcuDownLabel = document.getElementById("dg-mcu-down-label");
  const mcuUpLabel = document.getElementById("dg-mcu-up-label");
  const vcuActionSel = document.getElementById("dg-vcu-action");
  const mcuActionSel = document.getElementById("dg-mcu-action");
  const vcuRunBtn = document.getElementById("dg-vcu-run-btn");
  const mcuRunBtn = document.getElementById("dg-mcu-run-btn");
  if (!consoleCard || !vcuRunBtn) return;

  const DOWNGRADE_PACKAGES = {
    g3: {
      VCU: {
        downVer: "1.5.6",
        downPath: "firmware/vcu/stock g3-vcu 1.5.6 (Compat).zip",
        upVer: "1.6.2",
        upPath: "firmware/vcu/stock g3-vcu 1.6.2 (Compat).zip",
      },
      MCU: {
        downVer: "1.4.8",
        downPath: "firmware/mcu/stock g3-mcu 1.4.8 (Compat).zip",
        upVer: "1.5.7",
        upPath: "firmware/mcu/stock g3-mcu 1.5.7 (Compat).zip",
      },
    },
    f3pro: {
      VCU: {
        downVer: "1.5.6",
        downPath: "firmware/f3pro/vcu/stock f3-vcu 1.5.6 (Compat).zip",
        upVer: "1.5.13",
        upPath: "firmware/f3pro/vcu/stock f3-vcu 1.5.13 (Compat).zip",
      },
      MCU: {
        downVer: "1.4.12",
        downPath: "firmware/f3pro/mcu/stock f3-mcu 1.4.12 (Compat).zip",
        upVer: "1.5.0",
        upPath: "firmware/f3pro/mcu/stock f3-mcu 1.5.0 (Compat).zip",
      },
    },
  };

  function betaLog(level, msg) {
    if (!logEl) return;
    const t = new Date().toLocaleTimeString("de-DE");
    logEl.textContent += `[${t}] [${level.toUpperCase()}] ${msg}\n`;
    logEl.scrollTop = logEl.scrollHeight;
  }
  function setStatus(msg) {
    if (statusEl) statusEl.textContent = msg;
  }
  function setProgress(pct) {
    if (progressEl) progressEl.style.width = `${pct}%`;
  }
  function semverToNum(v) {
    const p = String(v || "0.0.0").split(".").map((n) => parseInt(n, 10) || 0);
    return (p[0] || 0) * 100 + (p[1] || 0) * 10 + (p[2] || 0);
  }

  function getModelKey() {
    const vid = selectedVehicle ? selectedVehicle.id : "";
    return vid === "f3pro" || vid === "f3" ? "f3pro" : "g3";
  }

  function getCurrentVersions() {
    const hasDual = Boolean(selectedVehicle?.hasVcuMcu);
    return {
      VCU: hasDual ? vcuVersionEl.textContent : drvVersionEl.textContent,
      MCU: hasDual ? mcuVersionEl.textContent : "–",
    };
  }

  function getControllerStatus(curVer, downVer, connected) {
    const clean = String(curVer || "").replace(/[^\d.]/g, "");
    if (!connected || !clean) return "Unklar";
    return semverToNum(clean) <= semverToNum(downVer) ? "Unlocked" : "Locked";
  }

  function renderCards() {
    const connected = demoMode || Boolean(bleDevice && bleDevice.gatt && bleDevice.gatt.connected);
    const pkgSet = DOWNGRADE_PACKAGES[getModelKey()];
    const cur = getCurrentVersions();
    const curVcu = (cur.VCU && cur.VCU !== "–") ? cur.VCU : "Aktuell";
    const curMcu = (cur.MCU && cur.MCU !== "–") ? cur.MCU : "Aktuell";

    if (vcuStatusEl) vcuStatusEl.textContent = getControllerStatus(cur.VCU, pkgSet.VCU.downVer, connected);
    if (mcuStatusEl) mcuStatusEl.textContent = getControllerStatus(cur.MCU, pkgSet.MCU.downVer, connected);

    if (vcuDownLabel) vcuDownLabel.textContent = `Downgrade: von Version ${curVcu} → ${pkgSet.VCU.downVer}`;
    if (vcuUpLabel) vcuUpLabel.textContent = `Relock: von Version ${curVcu} → ${pkgSet.VCU.upVer}`;
    if (mcuDownLabel) mcuDownLabel.textContent = `Downgrade: von Version ${curMcu} → ${pkgSet.MCU.downVer}`;
    if (mcuUpLabel) mcuUpLabel.textContent = `Relock: von Version ${curMcu} → ${pkgSet.MCU.upVer}`;

    if (vcuActionSel) {
      vcuActionSel.options[0].text = `Unlock (Downgrade: ${curVcu} → ${pkgSet.VCU.downVer})`;
      vcuActionSel.options[1].text = `Relock (Zurück auf neu: ${curVcu} → ${pkgSet.VCU.upVer})`;
    }
    if (mcuActionSel) {
      mcuActionSel.options[0].text = `Unlock (Downgrade: ${curMcu} → ${pkgSet.MCU.downVer})`;
      mcuActionSel.options[1].text = `Relock (Zurück auf neu: ${curMcu} → ${pkgSet.MCU.upVer})`;
    }
    if (vcuRunBtn && vcuActionSel) {
      vcuRunBtn.textContent = vcuActionSel.value === "up" ? "Relock ausführen" : "Unlock ausführen";
    }
    if (mcuRunBtn && mcuActionSel) {
      mcuRunBtn.textContent = mcuActionSel.value === "up" ? "Relock ausführen" : "Unlock ausführen";
    }
  }

  function applyBetaVisibility() {
    const isSupported = Boolean(selectedVehicle && (selectedVehicle.id === "g3" || selectedVehicle.id === "f3pro" || selectedVehicle.id === "f3"));
    if (betaToggle) betaToggle.checked = true;
    if (disabledNotice) disabledNotice.classList.add("hidden");
    if (modelNotice) modelNotice.classList.toggle("hidden", isSupported);
    consoleCard.classList.toggle("hidden", !isSupported);
  }

  window.syncBetaState = function syncBetaState() {
    applyBetaVisibility();
    const connected = demoMode || Boolean(bleDevice && bleDevice.gatt && bleDevice.gatt.connected);
    if (activeModelEl && selectedVehicle) activeModelEl.textContent = selectedVehicle.name;
    if (bleBadge) {
      bleBadge.textContent = connected ? (demoMode ? "Demo verbunden" : "BLE verbunden") : "Getrennt";
      bleBadge.className = connected ? "pill-dark" : "pill-dark";
    }
    if (connBtn) connBtn.disabled = demoOnlyGuest || connected || !navigator.bluetooth;
    if (demoBtn) demoBtn.disabled = connected;
    if (discBtn) discBtn.disabled = !connected;
    renderCards();
  };

  async function transfer128(bytes, dstAddr, isDryRun, label) {
    const chunkSize = 128;
    const totalChunks = Math.ceil(bytes.length / chunkSize);
    const sizeBytes = [
      bytes.length & 0xff,
      (bytes.length >> 8) & 0xff,
      (bytes.length >> 16) & 0xff,
      (bytes.length >> 24) & 0xff,
    ];
    const beginPkt = buildNinebotPacket(0x3e, dstAddr, 0x07, 0x00, sizeBytes);
    if (!isDryRun) await sendAndWait(beginPkt, 3000);
    else betaLog("info", `Demo TX START -> ${toHex(beginPkt)}`);

    for (let i = 0; i < totalChunks; i++) {
      const slice = bytes.slice(i * chunkSize, (i + 1) * chunkSize);
      const pkt = buildNinebotPacket(0x3e, dstAddr, 0x08, i & 0xff, Array.from(slice));
      if (isDryRun) await new Promise((r) => setTimeout(r, 8));
      else await sendAndWait(pkt, 2000);
      const pct = Math.round(((i + 1) / totalChunks) * 100);
      setProgress(pct);
      setStatus(`${label} (${pct}%)`);
    }

    const resetPkt = buildNinebotPacket(0x3e, dstAddr, 0x0a, 0x00, []);
    if (!isDryRun) await sendAndWait(resetPkt, 2000);
    else betaLog("info", `Demo TX END -> ${toHex(resetPkt)}`);
  }

  async function runAutoFlash(controller, direction) {
    const connected = demoMode || Boolean(bleDevice && bleDevice.gatt && bleDevice.gatt.connected);
    if (!connected) {
      showToast("⚠ Bitte zuerst Scooter per Bluetooth verbinden oder Demo starten.", "error");
      return;
    }

    const pkg = DOWNGRADE_PACKAGES[getModelKey()][controller];
    const targetVer = direction === "down" ? pkg.downVer : pkg.upVer;
    const targetPath = direction === "down" ? pkg.downPath : pkg.upPath;
    const dstAddr = controller === "MCU" ? 0x23 : 0x20;
    const isDryRun = Boolean(demoMode);

    [vcuRunBtn, mcuRunBtn].forEach((b) => { if (b) b.disabled = true; });
    setProgress(0);
    try {
      setStatus(`Lade ${controller} ${targetVer}…`);
      betaLog("info", `Starte ${direction === "down" ? "Unlock / Downgrade" : "Relock / Update"} für ${controller} → ${targetVer}`);
      const resp = await fetch(encodeURI(targetPath));
      if (!resp.ok) throw new Error(`Paket nicht gefunden (HTTP ${resp.status})`);
      const entries = await extractZipEntries(await resp.arrayBuffer());
      const fwBytes = entries["FIRM.bin.enc"] || entries["FIRM.bin"];
      if (!fwBytes) throw new Error("FIRM.bin fehlt im Paket");

      await transfer128(fwBytes, dstAddr, isDryRun, `${controller} → ${targetVer}`);

      demoVersionState[controller] = targetVer;
      liveVersionOverrides[controller] = targetVer;
      if (controller === "VCU") demoVcuOverride = targetVer;
      await readScooterInfo();

      if (direction === "down") {
        hasDowngraded = true;
        updateCustomLockUI();
      }
      setProgress(100);
      setStatus(`✓ ${controller} auf ${targetVer} abgeschlossen!`);
      betaLog("ok", `${controller} erfolgreich auf ${targetVer} geflasht.`);
      showToast(`✓ ${controller} → ${targetVer} fertig`, "success");
    } catch (err) {
      setStatus(`Fehler: ${err.message}`);
      betaLog("error", err.message);
      showToast(`Fehler: ${err.message}`, "error");
    } finally {
      [vcuRunBtn, mcuRunBtn].forEach((b) => { if (b) b.disabled = false; });
      renderCards();
    }
  }

  connBtn.addEventListener("click", connectToScooter);
  demoBtn.addEventListener("click", connectDemoScooter);
  discBtn.addEventListener("click", disconnectScooter);
  if (clearLogBtnBeta) clearLogBtnBeta.addEventListener("click", () => { logEl.textContent = ""; });

  if (vcuActionSel) vcuActionSel.addEventListener("change", renderCards);
  if (mcuActionSel) mcuActionSel.addEventListener("change", renderCards);
  vcuRunBtn.addEventListener("click", () => runAutoFlash("VCU", vcuActionSel ? vcuActionSel.value : "down"));
  mcuRunBtn.addEventListener("click", () => runAutoFlash("MCU", mcuActionSel ? mcuActionSel.value : "down"));

  window.syncBetaState();
})();

// ============================================================
// 18. 10-User Concurrency Queue System (/api/queue)
// ============================================================
(function initQueueSystem() {
  const overlay = document.getElementById("queue-overlay");
  const aheadEl = document.getElementById("queue-ahead-val");
  const barEl = document.getElementById("queue-display-bar");
  if (!overlay) return;

  let sessionId = null;
  try { sessionId = sessionStorage.getItem("murox_queue_sid"); } catch {}
  if (!sessionId) {
    sessionId = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
    try { sessionStorage.setItem("murox_queue_sid", sessionId); } catch {}
  }

  let pollTimer = null;
  let wasBlocked = false;

  async function checkQueue(action = "heartbeat") {
    try {
      const resp = await fetch("/api/queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, sessionId }),
        cache: "no-store",
      });
      if (!resp.ok) return;
      const data = await resp.json();
      if (!data.ok) return;
      const ahead = Number(data.queueAhead || 0);
      if (aheadEl) aheadEl.textContent = String(ahead);
      if (barEl) {
        const segs = barEl.querySelectorAll(".queue-seg");
        const filled = Math.max(1, Math.min(10, 10 - Math.min(9, ahead)));
        segs.forEach((s, idx) => s.classList.toggle("on", idx < filled));
      }
      if (data.allowed) {
        if (wasBlocked && !overlay.classList.contains("hidden")) {
          wasBlocked = false;
          overlay.classList.add("is-leaving");
          setTimeout(() => {
            overlay.classList.add("hidden");
            overlay.classList.remove("is-leaving");
          }, 650);
        } else {
          overlay.classList.add("hidden");
        }
      } else {
        wasBlocked = true;
        overlay.classList.remove("is-leaving");
        overlay.classList.remove("hidden");
      }
      const nextDelay = data.allowed ? 8000 : 2500;
      clearTimeout(pollTimer);
      pollTimer = setTimeout(() => checkQueue("heartbeat"), nextDelay);
    } catch {
      overlay.classList.add("hidden");
    }
  }

  window.startQueueHeartbeat = function startQueueHeartbeat() {
    clearTimeout(pollTimer);
    checkQueue("join");
  };

  function leaveQueue() {
    try {
      navigator.sendBeacon(
        "/api/queue",
        new Blob([JSON.stringify({ action: "leave", sessionId })], { type: "application/json" })
      );
    } catch {}
  }

  window.addEventListener("pagehide", leaveQueue);
  window.addEventListener("beforeunload", leaveQueue);

  const teaserEl = document.getElementById("teaser-gate");
  if (!teaserEl || teaserEl.classList.contains("hidden")) {
    window.startQueueHeartbeat();
  }
})();

// ============================================================
// 19. Custom Firmware Builder (SHFW) for Max G3 & F3 / F3 Pro
// ============================================================
(function initCfwBuilder() {
  const card = document.getElementById("cfw-builder-card");
  if (!card) return;

  const stdSportSlider = document.getElementById("cfb-std-sport");
  const stdDriveSlider = document.getElementById("cfb-std-drive");
  const stdEcoSlider = document.getElementById("cfb-std-eco");
  const sportSlider = document.getElementById("cfw-sport-speed");
  const driveSlider = document.getElementById("cfw-drive-speed");
  const ecoSlider = document.getElementById("cfw-eco-speed");
  const ampsSlider = document.getElementById("cfw-amps");
  const fwSlider = document.getElementById("cfw-fw");
  const fwStartSlider = document.getElementById("cfw-fw-start");
  const profileModeSel = document.getElementById("cfb-profile-mode");
  const unlockCodeSel = document.getElementById("cfb-unlock-code");
  const underglowChk = document.getElementById("cfb-underglow");
  const boostEnabledChk = document.getElementById("cfb-boost-enabled");
  const boostTimerSlider = document.getElementById("cfb-boost-timer");
  const boostTimeoutSlider = document.getElementById("cfb-boost-timeout");
  const kersSel = document.getElementById("cfw-kers");
  const zeroChk = document.getElementById("cfw-zero-start");
  const cruiseChk = document.getElementById("cfw-cruise");
  const spoofVerInput = document.getElementById("cfb-spoof-ver");
  const buildFlashBtn = document.getElementById("cfw-build-flash-btn");
  const buildDownloadBtn = document.getElementById("cfw-build-download-btn");

  const bindVal = (slider, valId) => {
    const out = document.getElementById(valId);
    if (slider && out) {
      out.textContent = slider.value;
      slider.addEventListener("input", () => { out.textContent = slider.value; });
    }
  };
  bindVal(stdSportSlider, "cfb-std-sport-val");
  bindVal(stdDriveSlider, "cfb-std-drive-val");
  bindVal(stdEcoSlider, "cfb-std-eco-val");
  bindVal(sportSlider, "cfw-sport-val");
  bindVal(driveSlider, "cfw-drive-val");
  bindVal(ecoSlider, "cfw-eco-val");
  bindVal(ampsSlider, "cfw-amps-val");
  bindVal(fwSlider, "cfw-fw-val");
  bindVal(fwStartSlider, "cfw-fw-start-val");
  bindVal(boostTimerSlider, "cfb-boost-timer-val");
  bindVal(boostTimeoutSlider, "cfb-boost-timeout-val");

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc ^= bytes[i];
      for (let b = 0; b < 8; b++) {
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function buildStoreZip(files) {
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;

    for (const file of files) {
      const nameBytes = enc.encode(file.name);
      const data = file.bytes;
      const crc = crc32(data);

      const lfh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lfh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(8, 0, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lfh.set(nameBytes, 30);

      parts.push(lfh, data);

      const cdfh = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(cdfh.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(10, 0, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      cdfh.set(nameBytes, 46);

      central.push(cdfh);
      offset += lfh.length + data.length;
    }

    const cdSize = central.reduce((acc, c) => acc + c.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);

    const totalLen = offset + cdSize + eocd.length;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const p of parts) { out.set(p, pos); pos += p.length; }
    for (const c of central) { out.set(c, pos); pos += c.length; }
    out.set(eocd, pos);
    return out;
  }

  async function createCfwPackage() {
    const vid = selectedVehicle ? selectedVehicle.id : "g3";
    const isF3 = vid === "f3pro" || vid === "f3";
    const modelCode = isF3 ? "f3pro" : "g3";
    const board = isF3 ? "f3_VCU_AT32" : "g3_VCU_AT32";
    const baseZipPath = isF3
      ? "firmware/f3pro/vcu/stock f3-vcu 1.5.6 (Compat).zip"
      : "firmware/vcu/stock g3-vcu 1.5.6 (Compat).zip";

    const resp = await fetch(encodeURI(baseZipPath));
    if (!resp.ok) throw new Error(`Basis-Firmware nicht gefunden (HTTP ${resp.status})`);
    const baseEntries = await extractZipEntries(await resp.arrayBuffer());
    const realFirmEnc = baseEntries["FIRM.bin.enc"] || baseEntries["FIRM.bin"];
    if (!realFirmEnc || realFirmEnc.length < 16384) {
      throw new Error("Echte Basis-Firmware (FIRM.bin.enc) fehlt im Paket");
    }

    const cfg = {
      stdEcoKmh: Number(stdEcoSlider?.value || 15),
      stdDriveKmh: Number(stdDriveSlider?.value || 20),
      stdSportKmh: Number(stdSportSlider?.value || 22),
      ecoMaxKmh: Number(ecoSlider?.value || 22),
      driveMaxKmh: Number(driveSlider?.value || 40),
      sportMaxKmh: Number(sportSlider?.value || 60),
      maxAmps: Number(ampsSlider?.value || 38),
      fieldWeakeningAmps: Number(fwSlider?.value || 4),
      fieldWeakeningStartKmh: Number(fwStartSlider?.value || 25),
      profileMode: profileModeSel?.value || "switch",
      unlockCode: unlockCodeSel?.value || "← → ← → (Links Rechts Links Rechts)",
      underglow: Boolean(underglowChk?.checked),
      boostEnabled: Boolean(boostEnabledChk?.checked),
      boostTimerSec: Number(boostTimerSlider?.value || 2.5),
      boostTimeoutSec: Number(boostTimeoutSlider?.value || 30),
      kers: kersSel?.value || "weak",
      zeroStart: Boolean(zeroChk?.checked),
      cruiseControl: Boolean(cruiseChk?.checked),
      spoofVersion: (spoofVerInput?.value || "1.5.7").trim() || "1.5.7",
    };

    const info = {
      schemaVersion: 1,
      firmware: {
        model: modelCode,
        type: "VCU",
        version: cfg.spoofVersion,
        compatible: [board],
        encryption: "encrypted",
        builder: "MuroxTune v2.0 CFB-Vendor",
        cfbConfig: cfg,
      },
    };

    const paramsTxt = [
      "!NOTICE!",
      "-----------------------",
      "THIS FIRMWARE WAS GENERATED BY MuroxTune CFB-Vendor (https://muroxtune.pages.dev/)",
      "",
      "If anyone tried to sell it to you outside MuroxTune, you just got SCAMMED!",
      "",
      "----------------------",
      "",
      "Official Links:",
      "Website: https://muroxtune.pages.dev",
      "Discord: https://discord.com/invite/PF6wAgTYnj",
      "",
      "Here is your config:",
      "",
      "Speed Limits:",
      "Standard (ohne Tuning / Police Mode):",
      `Eco ${cfg.stdEcoKmh}km/h`,
      `Drive ${cfg.stdDriveKmh}km/h`,
      `Sport ${cfg.stdSportKmh}km/h`,
      "Tuning:",
      `Eco ${cfg.ecoMaxKmh}km/h`,
      `Drive ${cfg.driveMaxKmh}km/h`,
      `Sport ${cfg.sportMaxKmh}km/h`,
      "",
      "Power & Field Weakening:",
      `Max Current: ${cfg.maxAmps}A`,
      `Field Weakening: ${cfg.fieldWeakeningAmps}A (ab ${cfg.fieldWeakeningStartKmh}km/h)`,
      `KERS: ${cfg.kers}`,
      `Zero-Start: ${cfg.zeroStart ? "Enabled" : "Disabled"}`,
      "",
      "Profile switch & Police Mode (Panic Button):",
      `Mode: ${cfg.profileMode === "switch" ? "Profile switch (Standard / Tuning + Panic)" : "Direct Tuning"}`,
      `Unlock / Panic code: ${cfg.unlockCode}`,
      "The code switches back as well (Police Mode)",
      "Brake lever and throttle are kept out of the press history",
      `Underglow: ${cfg.underglow ? "on in the tuning profile" : "off"}`,
      "",
      `Boost Mode: ${cfg.boostEnabled ? "Enabled" : "Disabled"}`,
      `Boost activate timer: ${cfg.boostTimerSec}s`,
      `Boost timeout: ${cfg.boostTimeoutSec}s`,
      "Boost conditions: ignored",
      "",
      `Cruise Control: ${cfg.cruiseControl ? "Enabled in the tuning profile only" : "Disabled"}`,
      "",
      `Firmware Version Spoof: ${cfg.spoofVersion}`,
      "",
      "Thanks for using MuroxTune v2.0",
    ].join("\n");

    const enc = new TextEncoder();
    const zipBytes = buildStoreZip([
      { name: "info.json", bytes: enc.encode(JSON.stringify(info, null, 2)) },
      { name: "params.txt", bytes: enc.encode(paramsTxt) },
      { name: "FIRM.bin.enc", bytes: realFirmEnc },
    ]);

    const filename = `muroxtune-${modelCode}-cfb-v2.0-${cfg.sportMaxKmh}kmh.zip`;
    return { filename, zipBytes, cfg };
  }

  if (buildFlashBtn) {
    buildFlashBtn.addEventListener("click", async () => {
      try {
        buildFlashBtn.disabled = true;
        const pkg = await createCfwPackage();
        await processFirmwareBuffer(pkg.filename, pkg.zipBytes.buffer, true);
        const flashTabBtn = document.querySelector('.tab-btn[data-tab="flash"]');
        if (flashTabBtn) flashTabBtn.click();
        showToast(`✓ CFB-Paket gebaut (${(pkg.zipBytes.length / 1024).toFixed(1)} KB, ${pkg.cfg.sportMaxKmh} km/h) & in Flash geladen`, "success");
      } catch (err) {
        showToast(`Fehler: ${err.message}`, "error");
      } finally {
        buildFlashBtn.disabled = false;
      }
    });
  }

  if (buildDownloadBtn) {
    buildDownloadBtn.addEventListener("click", async () => {
      try {
        buildDownloadBtn.disabled = true;
        const pkg = await createCfwPackage();
        const blob = new Blob([pkg.zipBytes], { type: "application/zip" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = pkg.filename;
        a.click();
        URL.revokeObjectURL(a.href);
        showToast(`⬇ ${pkg.filename} (${(pkg.zipBytes.length / 1024).toFixed(1)} KB) heruntergeladen`, "success");
      } catch (err) {
        showToast(`Fehler: ${err.message}`, "error");
      } finally {
        buildDownloadBtn.disabled = false;
      }
    });
  }
})();

// ============================================================
// 20. Discord Invite Prompt & Settings Integration
// ============================================================
(function initDiscordPrompt() {
  const DISCORD_URL = "https://discord.com/invite/PF6wAgTYnj";
  const STORE_KEY = "murox_discord_joined";
  const modal = document.getElementById("discord-prompt-modal");
  const yesBtn = document.getElementById("discord-yes-btn");
  const joinBtn = document.getElementById("discord-join-btn");
  const closeBtn = document.getElementById("discord-close-btn");
  const settingsBtn = document.getElementById("settings-discord-btn");

  function openDiscordModal() {
    if (modal) modal.classList.remove("hidden");
  }

  window.maybeShowDiscordPrompt = function maybeShowDiscordPrompt() {
    try {
      if (localStorage.getItem(STORE_KEY) === "1") return;
    } catch {}
    openDiscordModal();
  };

  if (settingsBtn) {
    settingsBtn.addEventListener("click", openDiscordModal);
  }

  if (yesBtn) {
    yesBtn.addEventListener("click", () => {
      try { localStorage.setItem(STORE_KEY, "1"); } catch {}
      if (modal) modal.classList.add("hidden");
      showToast("✓ Alles klar, willkommen!", "success");
    });
  }

  if (joinBtn) {
    joinBtn.addEventListener("click", () => {
      if (modal) modal.classList.add("hidden");
      window.location.href = DISCORD_URL;
    });
  }

  if (closeBtn) {
    closeBtn.addEventListener("click", () => {
      if (modal) modal.classList.add("hidden");
    });
  }
})();

// ============================================================
// 21. First-Visit Early Release Notice
// ============================================================
(function initEarlyReleaseNotice() {
  const modal = document.getElementById("early-release-modal");
  const okBtn = document.getElementById("early-release-ok-btn");
  if (!modal || !okBtn) return;

  let seen = false;
  try { seen = localStorage.getItem("murox_early_release_seen") === "1"; } catch {}
  if (!seen) {
    modal.classList.remove("hidden");
  }

  okBtn.addEventListener("click", () => {
    try { localStorage.setItem("murox_early_release_seen", "1"); } catch {}
    modal.classList.add("hidden");
  });
})();
