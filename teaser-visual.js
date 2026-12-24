(() => {
  const gate = document.getElementById("teaser-gate");
  const toggle = document.getElementById("teaser-theme-toggle");
  const layers = Array.from(document.querySelectorAll(".teaser-image-layer"));
  const indicators = Array.from(document.querySelectorAll(".teaser-dash"));
  const caption = document.getElementById("teaser-slide-caption");
  if (!gate || !toggle || layers.length !== 2 || !indicators.length) return;

  const slides = {
    dark: [
      ["dark-1.jpg", "dark-1.jpg", "X-Front und Scheinwerfer"],
      ["dark-2.jpg", "dark-2.jpg", "Digitales Display"],
      ["dark-3.jpg", "dark-3.jpg", "Bremsscheibe und Bremssattel"],
      ["dark-4.jpg", "motor-3d.jpg", "Motor in der Explosionsansicht"],
      ["dark-5.jpg", "dark-1.jpg", "Scooter im Detail"],
    ],
    light: [
      ["light-1.jpg", "light-1.jpg", "Lenker im Studio"],
      ["light-2.jpg", "light-2.jpg", "Vorderrad im Studio"],
      ["light-3.jpg", "light-1.jpg", "Display im Studio"],
      ["light-4.jpg", "light-2.jpg", "Bremse im Studio"],
      ["light-5.jpg", "light-1.jpg", "Scooter im Studio"],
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
      next.style.backgroundPosition = name === "dark-4.jpg" ? "center" : "70% center";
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
  indicators.forEach((button, i) => button.addEventListener("click", () => {
    selectSlide(i);
    restartCarousel();
  }));
  reducedMotion.addEventListener("change", restartCarousel);
  selectSlide(0);
  restartCarousel();
  applyTheme();
})();
