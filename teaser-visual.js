(() => {
  const gate = document.getElementById("teaser-gate");
  const toggle = document.getElementById("teaser-theme-toggle");
  const layers = Array.from(document.querySelectorAll(".teaser-image-layer"));
  const indicators = Array.from(document.querySelectorAll(".teaser-dash"));
  const caption = document.getElementById("teaser-slide-caption");
  if (!gate || !toggle || layers.length !== 2 || !indicators.length) return;

  const slides = {
    dark: [
      ["dark-1.webp", "dark-1.webp", "X-Front und Scheinwerfer"],
      ["dark-2.webp", "dark-2.webp", "Digitales Display"],
      ["dark-3.webp", "dark-3.webp", "Bremsscheibe und Bremssattel"],
      ["dark-4.webp", "dark-4.webp", "Motor in der Explosionsansicht"],
      ["dark-1.webp", "dark-1.webp", "Neue Gen3 Unlocks & Release"],
    ],
    light: [
      ["light-1.webp", "light-1.webp", "Lenker im Studio"],
      ["light-1.webp", "light-1.webp", "CHFW — Custom Tuning"],
      ["light-1.webp", "light-1.webp", "Map-Projekt & Telemetrie"],
      ["light-1.webp", "light-1.webp", "Unschlagbare Launch-Preise"],
      ["light-1.webp", "light-1.webp", "Full Release am 01.01.2027"],
    ],
  };

  let theme = "dark";
  try { if (localStorage.getItem("murox_teaser_theme") === "light") theme = "light"; } catch {}
  let visibleLayer = 0;
  let slideIndex = 0;
  let requestId = 0;
  let lastSlide = "";
  const images = new Map();

  function loadImage(name, fallback) {
    if (!images.has(name)) {
      images.set(name, new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(`assets/${name}`);
        img.onerror = () => resolve(`assets/${fallback}`);
        img.src = `assets/${name}`;
      }));
    }
    return images.get(name);
  }

  function renderSlide() {
    const index = slideIndex;
    const key = `${theme}-${index}`;
    if (key === lastSlide) return;
    lastSlide = key;
    const currentRequest = ++requestId;
    const [name, fallback, title] = slides[theme][index];
    if (caption) caption.textContent = `${String(index + 1).padStart(2, "0")} / ${title}`;
    indicators.forEach((button, i) => button.setAttribute("aria-label", `Bild ${i + 1} von 5`));
    loadImage(name, fallback).then((path) => {
      if (currentRequest !== requestId) return;
      const nextLayer = 1 - visibleLayer;
      const next = layers[nextLayer];
      next.classList.remove("is-visible");
      next.style.backgroundImage = `url("${path}")`;
      next.style.backgroundPosition = name === "dark-4.webp" ? "center" : name === "dark-3.webp" ? "78% center" : "center";
      void next.offsetWidth;
      next.classList.add("is-visible");
      layers[visibleLayer].classList.remove("is-visible");
      visibleLayer = nextLayer;
    });
  }

  function applyTheme() {
    gate.dataset.theme = theme;
    const light = theme === "light";
    toggle.setAttribute("aria-pressed", String(light));
    toggle.setAttribute("aria-label", light ? "Dunklen Modus aktivieren" : "Hellen Modus aktivieren");
    toggle.querySelector(".teaser-toggle-label").textContent = light ? "Dark" : "Light";
    renderSlide();
  }

  toggle.addEventListener("click", () => {
    theme = theme === "dark" ? "light" : "dark";
    try { localStorage.setItem("murox_teaser_theme", theme); } catch {}
    applyTheme();
  });

  function selectSlide(index) {
    slideIndex = index % indicators.length;
    indicators.forEach((button, i) => {
      button.classList.toggle("active", i === slideIndex);
      button.setAttribute("aria-selected", String(i === slideIndex));
    });
    renderSlide();
  }
  let timer;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  function restartCarousel() {
    clearInterval(timer);
    if (!reducedMotion.matches) {
      timer = setInterval(() => {
        if (!document.hidden && !gate.classList.contains("hidden")) selectSlide(slideIndex + 1);
      }, 6500);
    }
  }
  /* ===========================================================
   * NEW: Auto-Update Message Logic
   * Called by app.js when the main gate timer expires
   * ===========================================================
   */
  function showUpdateMessage() {
    console.log("Teaser Gate: Timer expired. Showing Update message.");
    // 1. Stop all visuals
    clearInterval(timer);

    // 2. Disable interaction
    toggle.disabled = true;
    indicators.forEach(button => button.disabled = true);

    // 3. Hide the carousel container and show the message overlay
    if (gate) {
      gate.innerHTML = `
        <div class="update-message-overlay">
          <h1 class="update-message-title">🎉 Update Verfügbar! 🎉</h1>
          <h2 class="update-message-subtitle">Wir haben ein neues Update gemacht.</h2>
          <p class="update-message-description">Bitte frische Seite laden oder im Backend manuell freigeben.</p>
          <button id="reload-btn" class="btn primary" onclick="window.location.reload()">Seite neu laden</button>
        </div>
      `;
      // Add necessary styling/classes to the container if needed
      gate.querySelector('.teaser-content')?.classList.add('hidden');
    }
  }

  // Export the function so app.js can call it.
  window.showUpdateMessage = showUpdateMessage;
})();
