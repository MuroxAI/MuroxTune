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
  indicators.forEach((b, i) => b.addEventListener("click", () => { selectSlide(i); restartCarousel(); }));
  reducedMotion.addEventListener("change", restartCarousel);
  selectSlide(0);
  restartCarousel();
  applyTheme();

  /* ===========================================================
   * Auto-Update Message Logic
   * ===========================================================
   */
  function showUpdateMessage(onEnterCallback) {
    clearInterval(timer);
    if (toggle) toggle.disabled = true;
    indicators.forEach((button) => { button.disabled = true; });
    if (typeof window.launchFireworksFinale === "function") {
      window.launchFireworksFinale();
    }
    if (gate) {
      gate.innerHTML = `
        <div class="update-message-overlay">
          <h1 class="update-message-title">🎆 Frohes Neues Jahr 2027! 🎆</h1>
          <h2 class="update-message-subtitle">MuroxTune v2.0 ist jetzt live</h2>
          <p class="update-message-description">Das neue Update mit Schwarz-Weiß-UI, Downgrade-Tab &amp; CFW-Builder steht bereit.</p>
          <button id="reload-btn" type="button" class="update-message-btn">MuroxTune v2.0 öffnen →</button>
        </div>
      `;
      const btn = document.getElementById("reload-btn");
      if (btn) {
        btn.addEventListener("click", () => {
          gate.style.transition = "opacity 0.6s ease";
          gate.style.opacity = "0";
          setTimeout(() => {
            if (typeof onEnterCallback === "function") {
              onEnterCallback();
            } else if (typeof window.enterAppAfterTeaser === "function") {
              window.enterAppAfterTeaser();
            } else {
              window.location.href = "/";
            }
          }, 550);
        });
      }
    }
  }

  window.showUpdateMessage = showUpdateMessage;
})();
