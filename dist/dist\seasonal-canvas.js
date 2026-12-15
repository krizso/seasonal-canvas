/**
 * Seasonal Canvas Animation Engine
 * Version: 0.4.0-beta.1
 */

const VERSION = "0.4.0-beta.1";
const OVERLAY_PIXEL_BUDGET = 3_000_000;
const SNOW_SAMPLE_SPACING = 12;
const MAX_SNOW_SUBDIVISIONS = 16;
const SHOVEL_MARGIN = 42;
const SHOVEL_SPEED = 100;
const SHOVEL_SCOOP_SECONDS = 0.34;
const MAX_SNOW_SPRAY = 36;
const SNOW_PROFILE = [
  0.71, 0.65, 0.69, 0.80, 0.93, 1, 1, 0.92, 0.80, 0.74, 0.78,
  0.83, 0.78, 0.66, 0.62, 0.69, 0.80, 0.93, 0.96, 0.86, 0.73
];

function smoothstep(fraction) {
  return fraction * fraction * (3 - 2 * fraction);
}

function interpolateSnow(samples, position) {
  const left = Math.min(Math.floor(position), samples.length - 2);
  const weight = smoothstep(position - left);
  return samples[left] * (1 - weight) + samples[left + 1] * weight;
}

function pickSeconds([min, max]) {
  return 60 * (min + (max - min) * Math.random());
}

class SeasonalCanvas extends HTMLElement {
  constructor() {
    super();

    this.attachShadow({ mode: "open" });

    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: block;
          width: 100%;
          pointer-events: none;
        }

        .seasonal-container {
          position: relative;
          overflow: hidden;
        }

        canvas {
          display: block;
          width: 100%;
          height: 100%;
          pointer-events: none;
        }
      </style>

      <div class="seasonal-container">
        <canvas aria-hidden="true"></canvas>
      </div>
      <div class="seasonal-preview" hidden>Fullscreen snow overlay</div>
    `;

    this._card = this.shadowRoot.querySelector(".seasonal-container");
    this._previewLabel = this.shadowRoot.querySelector(".seasonal-preview");
    this._canvas = this.shadowRoot.querySelector("canvas");
    this._ctx = this._canvas.getContext("2d");

    this._particles = [];
    this._snowDepths = null;
    this._snowProfile = null;
    this._weather = null;
    this._shoveler = null;
    this._shovelWait = 0;
    this._snowSpray = [];
    this._width = 0;
    this._height = 0;
    this._raf = null;
    this._lastFrame = null;
    this._lastDraw = null;
    this._visible = false;
    this._diagnosticPanel = null;
    this._diagnosticSample = null;

    this._tick = this._tick.bind(this);
    this._sync = this._sync.bind(this);
    this._syncView = () => {
      if (this._config?.view_paths.length) this._sync();
    };
  }

  setConfig(config) {
    const clamp = (value, fallback, min, max) => {
      const n = Number(value);
      return Number.isFinite(n)
        ? Math.min(max, Math.max(min, n))
        : fallback;
    };
    const minutes = (value, fallback, minimum) => {
      const [first, second = first] = Array.isArray(value) ? value : [value, value];
      const low = clamp(first ?? fallback, fallback, minimum, 1440);
      const high = clamp(second ?? fallback, fallback, minimum, 1440);
      return [Math.min(low, high), Math.max(low, high)];
    };
    const viewPaths = config.view_paths ?? [];
    if (!Array.isArray(viewPaths) ||
        viewPaths.some((path) => typeof path !== "string" || !path.startsWith("/"))) {
      throw new Error("view_paths must be a list of absolute dashboard paths");
    }

    const nextConfig = {
      scene: config.scene ?? "winter",
      mode: config.mode ?? "card",
      view_paths: viewPaths.map((path) => path.replace(/\/+$/, "")),
      enabled: config.enabled !== false,
      debug: config.debug === true,
      respect_reduced_motion: config.respect_reduced_motion !== false,
      max_fps: clamp(config.max_fps, 24, 1, 24),
      intensity: clamp(config.intensity, 0.6, 0, 1),
      height: clamp(config.height, 180, 40, 1000),
      accumulation: {
        enabled: config.accumulation?.enabled === true,
        max_height: clamp(config.accumulation?.max_height ?? 40, 40, 0, 120),
        rate: clamp(config.accumulation?.rate ?? 1, 1, 0, 5)
      },
      snowfall: config.mode === "overlay" && config.snowfall?.mode === "scheduled"
        ? {
          duration: minutes(config.snowfall.duration_minutes, 45, 1 / 60),
          pause: minutes(config.snowfall.pause_minutes, 90, 0)
        }
        : null,
      snow_removal: {
        enabled: config.snow_removal?.enabled === true,
        interval: 60 * clamp(config.snow_removal?.interval_minutes ?? 60, 60, 0, 1440),
        speed: clamp(config.snow_removal?.speed ?? 1, 1, 0.25, 4)
      }
    };

    if (nextConfig.scene !== "winter") {
      throw new Error("Unsupported seasonal scene");
    }
    if (nextConfig.mode !== "card" && nextConfig.mode !== "overlay") {
      throw new Error("Seasonal mode must be card or overlay");
    }
    if (!this._ctx) {
      throw new Error("The seasonal animation requires a 2D canvas context");
    }

    const overlay = nextConfig.mode === "overlay";
    if (this._config?.mode !== nextConfig.mode) {
      this._stop();
      this._canvas.toggleAttribute("data-seasonal-canvas-overlay", overlay);
      if (overlay) {
        this._canvas.remove();
        this._canvas.width = 0;
        this._canvas.height = 0;
        Object.assign(this._canvas.style, {
          position: "fixed",
          inset: "0",
          width: "100%",
          height: "100%",
          display: "block",
          margin: "0",
          padding: "0",
          border: "0",
          background: "transparent",
          boxShadow: "none",
          pointerEvents: "none",
          zIndex: "4"
        });
      } else {
        this._canvas.removeAttribute("style");
        this._card.append(this._canvas);
      }
    }

    const snowfallChanged = JSON.stringify(this._config?.snowfall ?? null) !==
      JSON.stringify(nextConfig.snowfall);
    this._config = nextConfig;
    if (snowfallChanged) {
      this._particles = [];
      this._resetWinter();
    }
    const accumulation = nextConfig.accumulation;
    this._snowDepths = overlay && accumulation.enabled && accumulation.max_height > 0
      ? this._snowDepths ?? []
      : null;
    if (!this._snowDepths) this._snowProfile = null;
    if (!this._snowDepths || !nextConfig.snow_removal.enabled) {
      this._shoveler = null;
      this._shovelWait = 0;
      this._snowSpray.length = 0;
    }
    this._diagnosticSample = null;
    this._card.hidden = overlay;
    this._card.style.height = `${nextConfig.height}px`;
    this._previewLabel.hidden = !overlay || !this.preview;
    this._sync();
  }

  get preview() {
    return this._preview === true;
  }

  set preview(value) {
    this._preview = value;
    this._previewLabel.hidden = this._config?.mode !== "overlay" || !this.preview;
    this._sync();
  }

  connectedCallback() {
    this._visible = false;

    this._resizeObserver = new ResizeObserver(this._sync);
    this._resizeObserver.observe(this);

    this._intersectionObserver = new IntersectionObserver(
      ([entry], observer) => {
        if (observer !== this._intersectionObserver) return;
        this._visible = entry.isIntersecting;
        this._sync();
      }
    );

    this._intersectionObserver.observe(this);

    document.addEventListener(
      "visibilitychange",
      this._sync
    );
    window.addEventListener("resize", this._sync);
    window.addEventListener("location-changed", this._syncView);
    window.addEventListener("popstate", this._syncView);

    this._motionPreference = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    );

    this._motionPreference.addEventListener(
      "change",
      this._sync
    );

    this._sync();
  }

  disconnectedCallback() {
    this._stop();

    this._resizeObserver?.disconnect();
    this._intersectionObserver?.disconnect();
    this._resizeObserver = null;
    this._intersectionObserver = null;

    document.removeEventListener(
      "visibilitychange",
      this._sync
    );
    window.removeEventListener("resize", this._sync);
    window.removeEventListener("location-changed", this._syncView);
    window.removeEventListener("popstate", this._syncView);

    this._motionPreference?.removeEventListener(
      "change",
      this._sync
    );
    this._motionPreference = null;

    this._visible = false;
    this._particles = [];
    this._snowDepths?.fill(0);
    this._resetWinter();
  }

  getCardSize() {
    if (this._config?.mode === "overlay") return this.preview ? 1 : 0;
    return Math.ceil((this._config?.height ?? 180) / 50);
  }

  getGridOptions() {
    return {
      columns: 12,
      rows: "auto"
    };
  }

  _resize(overlay) {
    const { width, height } = this._canvas.getBoundingClientRect();
    if (width <= 0 || height <= 0) return false;

    let dpr = Math.min(window.devicePixelRatio || 1, overlay ? 1.5 : 2);
    if (overlay) {
      dpr = Math.min(dpr, Math.sqrt(OVERLAY_PIXEL_BUDGET / (width * height)));
    }

    const pixelWidth = Math.max(1, Math.floor(width * dpr));
    const pixelHeight = Math.max(1, Math.floor(height * dpr));
    const resized = width !== this._width || height !== this._height;
    if (resized) this._snowSpray.length = 0;
    const canvas = this._canvas;
    if (resized || canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      this._diagnosticSample = null;
    }
    // Shrink the old dimension first when switching between orientations.
    if (canvas.height > pixelHeight) canvas.height = pixelHeight;
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    this._ctx.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);

    if (resized && this._weather?.phase === "draining" && this._width && this._height) {
      for (const particle of this._particles) {
        particle.x *= width / this._width;
        particle.y = height - (this._height - particle.y) * height / this._height;
      }
    }
    this._width = width;
    this._height = height;
    if (this._snowDepths) {
      this._resizeSnow();
    }

    if (!this._weather || this._weather.phase === "falling") {
      const count = this._particleCount();
      if (resized || count !== this._particles.length) {
        this._particles = this._weather
          ? this._newFallingParticles()
          : Array.from({ length: count }, () => this._createParticle(true));
      }
    }
    if (this._weather?.phase === "pause") this._weather.repaint = true;
    return true;
  }

  _resizeSnow() {
    const profileSegments = SNOW_PROFILE.length - 1;
    const subdivisions = Math.min(
      MAX_SNOW_SUBDIVISIONS,
      Math.ceil(this._width / (profileSegments * SNOW_SAMPLE_SPACING))
    );
    const segments = profileSegments * subdivisions;
    const previous = this._snowDepths;
    if (previous.length !== segments + 1) {
      this._snowProfile = Array.from({ length: segments + 1 }, (_, index) =>
        interpolateSnow(SNOW_PROFILE, index / subdivisions)
      );
      this._snowDepths = Array.from({ length: segments + 1 }, (_, index) =>
        previous.length ? interpolateSnow(previous, index / segments * (previous.length - 1)) : 0
      );
    }

    const heightLimit = Math.min(this._config.accumulation.max_height, this._height);
    for (let index = 0; index <= segments; index++) {
      this._snowDepths[index] = Math.min(this._snowDepths[index], heightLimit * this._snowProfile[index]);
    }
  }

  getSnowDepth(x) {
    const depths = this._snowDepths;
    if (!depths?.length || !this._width || !Number.isFinite(x) || x < 0 || x > this._width) return 0;
    return interpolateSnow(depths, x / this._width * (depths.length - 1));
  }

  // Coordinates and depth are in CSS pixels. The default clears the full depth.
  clearSnow(fromX, toX, depth = Infinity) {
    const depths = this._snowDepths;
    if (!depths?.length || !this._width || !Number.isFinite(fromX) || !Number.isFinite(toX)) return;
    if (typeof depth !== "number" || !(depth > 0)) return;

    const scale = (depths.length - 1) / this._width;
    const first = Math.max(0, Math.ceil(Math.min(fromX, toX) * scale));
    const last = Math.min(depths.length - 1, Math.floor(Math.max(fromX, toX) * scale));
    for (let index = first; index <= last; index++) {
      depths[index] = Math.max(0, depths[index] - depth);
    }
    if (this._weather?.phase === "pause") this._weather.repaint = true;
  }

  _snowStats() {
    const depths = this._snowDepths;
    const last = depths.length - 1;
    let total = 0;
    let capacity = 0;
    let max = 0;

    for (let index = 0; index <= last; index++) {
      const weight = index === 0 || index === last ? 0.5 : 1;
      total += depths[index] * weight;
      capacity += this._snowProfile[index] * weight;
      max = Math.max(max, depths[index]);
    }
    capacity *= Math.min(this._config.accumulation.max_height, this._height);

    return { average: total / last, max, percent: Math.min(100, 100 * total / capacity) };
  }

  _createParticle(initial = false) {
    return {
      x: Math.random() * this._width,
      y: initial ? Math.random() * this._height : -8,
      radius: 0.8 + Math.random() * 2.2,
      speed: 15 + Math.random() * 30,
      drift: 4 + Math.random() * 12,
      phase: Math.random() * Math.PI * 2,
      opacity: 0.3 + Math.random() * 0.6
    };
  }

  _particleCount() {
    return Math.min(
      this._config.mode === "overlay" ? 300 : 120,
      Math.round(this._width * this._height * this._config.intensity / 1800)
    );
  }

  _resetWinter() {
    const snowfall = this._config?.snowfall;
    this._weather = snowfall ? { phase: "falling", remaining: pickSeconds(snowfall.duration) } : null;
    this._shoveler = null;
    this._shovelWait = 0;
    this._snowSpray.length = 0;
  }

  _newFallingParticles() {
    return Array.from({ length: this._particleCount() }, () => {
      const particle = this._createParticle();
      particle.y -= Math.random() * Math.min(this._height, 120);
      return particle;
    });
  }

  _updateSnowfall(elapsed) {
    const weather = this._weather;
    if (!weather || (weather.phase !== "falling" && weather.phase !== "pause")) return;
    weather.remaining = Math.max(0, weather.remaining - elapsed);
    if (weather.remaining > 0) return;

    if (weather.phase === "falling") {
      weather.phase = "draining";
    } else {
      this._resetWinter();
      this._particles = this._newFallingParticles();
    }
  }

  _sync() {
    if (!this.isConnected || !this._config || document.hidden) {
      this._stop();
      return;
    }

    const viewPaths = this._config.view_paths;
    if (viewPaths.length && !viewPaths.includes(window.location.pathname.replace(/\/+$/, ""))) {
      this._stop();
      return;
    }

    const overlay = this._config.mode === "overlay";
    // The overlay follows the view even when its zero-height card is offscreen.
    const visible = overlay
      ? !this.preview && this.getBoundingClientRect().width > 0 &&
        getComputedStyle(this).visibility === "visible"
      : this._visible;
    if (!visible) {
      this._stop();
      return;
    }

    if (!this._config.enabled || this._config.intensity === 0) {
      this._stop();
      this._syncDiagnostics("Disabled");
      return;
    }
    if (this._config.respect_reduced_motion && this._motionPreference?.matches) {
      this._stop();
      this._syncDiagnostics("Paused · reduced motion");
      return;
    }

    if (overlay && !this._canvas.isConnected) {
      document.body.append(this._canvas);
    }

    if (this._resize(overlay)) {
      this._start();
      this._syncDiagnostics("Running");
    } else {
      this._stop();
      this._syncDiagnostics("Waiting for Canvas");
    }
  }

  _syncDiagnostics(status) {
    if (!this._config.debug || this.preview) {
      this._removeDiagnostics();
      return;
    }

    if (!this._diagnosticPanel) {
      const panel = document.createElement("pre");
      panel.setAttribute("data-seasonal-canvas-diagnostics", "");
      Object.assign(panel.style, {
        position: "fixed",
        right: "max(12px, env(safe-area-inset-right, 0px))",
        bottom: "max(12px, env(safe-area-inset-bottom, 0px))",
        zIndex: "5",
        pointerEvents: "none",
        maxWidth: "calc(100% - 24px)",
        boxSizing: "border-box",
        margin: "0",
        padding: "10px 12px",
        border: "1px solid #536578",
        borderRadius: "8px",
        background: "#151b23",
        color: "#eaf2f8",
        font: "12px/1.45 ui-monospace, monospace",
        whiteSpace: "pre-wrap",
        overflowWrap: "anywhere"
      });
      this._diagnosticPanel = panel;
    }

    if (this._diagnosticSample) return;
    if (this._raf !== null) {
      this._diagnosticSample = { since: null, frames: 0, totalMs: 0, maxMs: 0 };
    }
    this._renderDiagnostics(status);
    if (!this._diagnosticPanel.isConnected) document.body.append(this._diagnosticPanel);
  }

  _removeDiagnostics() {
    this._diagnosticPanel?.remove();
    this._diagnosticPanel = null;
    this._diagnosticSample = null;
  }

  _renderDiagnostics(status, elapsedMs) {
    const sample = this._diagnosticSample;
    const running = this._raf !== null;
    const overlay = this._config.mode === "overlay";
    const { width, height } = this._canvas;
    const pixels = running ? width * height : 0;
    const effectiveDpr = running ? (width / this._width).toFixed(2) : "—";
    const rgba = (pixels * 4 / 1048576).toFixed(2);
    const budget = overlay
      ? ` / ${OVERLAY_PIXEL_BUDGET.toLocaleString("en-US")} px · ${pixels <= OVERLAY_PIXEL_BUDGET ? "OK" : "OVER"}`
      : " px";
    const fps = elapsedMs ? (sample.frames * 1000 / elapsedMs).toFixed(1) : "—";
    const drawing = elapsedMs && sample.frames
      ? `${(sample.totalMs / sample.frames).toFixed(2)} / ${sample.maxMs.toFixed(2)} ms`
      : "—";

    const lines = [
      `Seasonal Canvas v${VERSION}`,
      `${overlay ? "Overlay" : "Card"} · ${status}`,
      `Draw FPS / limit: ${fps} / ${this._config.max_fps}`,
      `Draw JS avg / max: ${drawing}`,
      `Viewport: ${window.innerWidth} × ${window.innerHeight} CSS px`,
      `Canvas: ${running ? `${width} × ${height} px` : "—"}`,
      `DPR device / effective: ${(window.devicePixelRatio || 1).toFixed(2)} / ${effectiveDpr}`,
      `Pixels: ${pixels.toLocaleString("en-US")}${budget}`,
      `RGBA: ${rgba} MiB · Particles: ${running ? this._particles.length : 0}`
    ];
    if (running && this._snowDepths?.length) {
      const { average, max, percent } = this._snowStats();
      lines.push(`Snow avg / max: ${average.toFixed(1)} / ${max.toFixed(1)} CSS px · ${percent.toFixed(0)}%`);
    }
    if (running && this._weather) {
      const { phase, remaining } = this._weather;
      lines.push(`Snowfall: ${phase}${phase === "falling" || phase === "pause" ? ` · ${Math.ceil(remaining)} s` : ""}`);
    }
    if (running && this._snowDepths && this._config.snow_removal.enabled) {
      const shovel = this._shoveler
        ? (this._shoveler.progress < 1 ? "outbound" : "returning")
        : "waiting";
      lines.push(`Shoveler: ${shovel}`);
    }
    this._diagnosticPanel.textContent = lines.join("\n");
  }

  _start() {
    if (this._raf !== null) return;

    this._lastFrame = null;
    this._lastDraw = null;
    this._raf = requestAnimationFrame(this._tick);
  }

  _stop() {
    this._removeDiagnostics();
    if (this._raf !== null) {
      cancelAnimationFrame(this._raf);
      this._ctx.clearRect(0, 0, this._width, this._height);
    }

    this._raf = null;
    this._lastFrame = null;
    this._lastDraw = null;

    if (this._config?.mode === "overlay" && this._canvas.isConnected) {
      this._canvas.remove();
      this._canvas.width = 0;
      this._canvas.height = 0;
      if (!this._weather) {
        this._width = 0;
        this._height = 0;
        this._particles = [];
      }
    }
  }

  _tick(now) {
    const interval = 1000 / this._config.max_fps;
    const sample = this._diagnosticSample;
    if (sample) sample.since ??= now;

    if (this._lastFrame === null) {
      this._lastFrame = now;
      this._lastDraw = now;
    }

    const elapsed = now - this._lastFrame;

    if (elapsed >= interval) {
      const elapsedSeconds = (now - this._lastDraw) / 1000;
      const dt = Math.min(elapsedSeconds, Math.max(100, interval) / 1000);

      this._lastFrame = now - (elapsed % interval);
      this._lastDraw = now;
      const drawStart = sample ? performance.now() : 0;
      const painted = this._draw(dt, now / 1000, elapsedSeconds);
      if (sample && painted !== false) {
        const drawMs = performance.now() - drawStart;
        sample.frames++;
        sample.totalMs += drawMs;
        sample.maxMs = Math.max(sample.maxMs, drawMs);
      }
    }

    if (sample && now - sample.since >= 1000) {
      this._renderDiagnostics("Running", now - sample.since);
      sample.since = now;
      sample.frames = 0;
      sample.totalMs = 0;
      sample.maxMs = 0;
    }

    this._raf = requestAnimationFrame(this._tick);
  }

  _draw(dt, time, elapsed = dt) {
    const ctx = this._ctx;
    this._updateSnowfall(elapsed);
    const draining = this._weather?.phase === "draining";
    if (this._weather?.phase === "pause") {
      if (!this._weather.repaint && !this._snowSpray.length) return false;
      this._weather.repaint = false;
    }
    let remainingParticles = 0;
    const heightLimit = this._snowDepths
      ? Math.min(this._config.accumulation.max_height, this._height)
      : 0;

    ctx.clearRect(0, 0, this._width, this._height);
    ctx.fillStyle = "#ffffff";

    for (const p of this._particles) {
      p.y += p.speed * dt;

      p.x += Math.sin(
        time * 0.8 + p.phase
      ) * p.drift * dt;

      const landed = heightLimit > 0 && this._landOnSnow(p, heightLimit);
      if (landed || p.y > this._height + 8) {
        if (draining) continue;
        Object.assign(p, this._createParticle());
      }
      if (draining) this._particles[remainingParticles++] = p;

      if (p.x < -8) p.x = this._width + 8;
      if (p.x > this._width + 8) p.x = -8;

      ctx.globalAlpha = p.opacity;

      ctx.beginPath();
      ctx.arc(
        p.x,
        p.y,
        p.radius,
        0,
        Math.PI * 2
      );

      ctx.fill();
    }

    if (draining) {
      this._particles.length = remainingParticles;
      if (!remainingParticles) this._weather.phase = "final";
    }
    this._updateShoveler(dt, elapsed);
    ctx.globalAlpha = 1;
    if (this._snowDepths) this._drawSnow();
    if (this._shoveler) this._drawShoveler();
    if (this._snowSpray.length) this._drawSnowSpray(dt);
  }

  _updateShoveler(dt, elapsed) {
    if (this._shoveler) {
      this._advanceShoveler(dt);
      if (this._shoveler) return;
      // Start the next interval once the return pass is complete.
      this._shovelWait = 0;
      elapsed = 0;
    }

    const { enabled, interval } = this._config.snow_removal;
    const canShovel = enabled && this._snowDepths?.length > 1;
    const phase = this._weather?.phase;
    if (phase === "final") {
      if (canShovel && this._snowDepths.some((depth) => depth > 0)) {
        this._shoveler = { progress: 0, scoop: 0 };
      } else {
        this._weather.phase = "pause";
        this._weather.remaining = pickSeconds(this._config.snowfall.pause);
        this._weather.repaint = true;
      }
      return;
    }

    if (!canShovel || (phase && phase !== "falling")) return;
    this._shovelWait = Math.min(interval, this._shovelWait + elapsed);
    if (this._shovelWait >= interval && this._snowDepths.some((depth) => depth > 0)) {
      this._shoveler = { progress: 0, scoop: 0 };
    }
  }

  _bladeX(progress) {
    return Math.min(progress, 2 - progress) * (this._width + 2 * SHOVEL_MARGIN) - SHOVEL_MARGIN;
  }

  _advanceShoveler(dt) {
    const shoveler = this._shoveler;
    shoveler.scoop = Math.max(0, shoveler.scoop - dt);
    const previous = shoveler.progress;
    const distance = SHOVEL_SPEED * this._config.snow_removal.speed * dt;
    const next = Math.min(2, previous + distance / (this._width + 2 * SHOVEL_MARGIN));
    if (previous < 1) {
      this._sweepSnow(this._bladeX(previous), this._bladeX(Math.min(next, 1)), true);
    }
    if (next > 1) {
      this._sweepSnow(this._bladeX(Math.max(previous, 1)), this._bladeX(next), false);
    }
    shoveler.progress = next;
    if (next === 2) this._shoveler = null;
  }

  _sweepSnow(fromX, toX, outbound) {
    const depths = this._snowDepths;
    const scale = (depths.length - 1) / this._width;
    // Exclude the previously visited end so advancing the shovel halves each sample once.
    const first = outbound ? Math.floor(fromX * scale) + 1 : Math.ceil(toX * scale);
    const last = outbound ? Math.floor(toX * scale) : Math.ceil(fromX * scale) - 1;
    const fractionRemoved = outbound ? 0.5 : 1;
    let removed = 0;
    let surface = 0;
    let sprayX = 0;
    for (let index = Math.max(0, first); index <= Math.min(last, depths.length - 1); index++) {
      const depth = depths[index];
      removed += depth * fractionRemoved;
      depths[index] = depth * (1 - fractionRemoved);
      if (depth > surface) {
        surface = depth;
        sprayX = index / scale;
      }
    }

    if (removed >= 0.5 && !this._shoveler.scoop) {
      this._shoveler.scoop = SHOVEL_SCOOP_SECONDS;
      this._throwSnow(sprayX, this._height - surface - 2, outbound ? 1 : -1, removed);
    }
  }

  _throwSnow(x, y, direction, removed) {
    const count = Math.min(7, 3 + Math.floor(removed / 4), MAX_SNOW_SPRAY - this._snowSpray.length);
    for (let index = 0; index < count; index++) {
      const duration = 0.32 + Math.random() * 0.25;
      this._snowSpray.push({
        x,
        y,
        vx: direction * (20 + Math.random() * 48),
        vy: -(34 + Math.random() * 37),
        radius: 0.85 + Math.random() * 1.2,
        duration,
        remaining: duration
      });
    }
  }

  _drawSnowSpray(dt) {
    const ctx = this._ctx;
    let active = 0;
    ctx.fillStyle = "#edf5ff";
    for (const grain of this._snowSpray) {
      grain.remaining -= dt;
      grain.x += grain.vx * dt;
      grain.y += grain.vy * dt;
      grain.vy += 170 * dt;
      if (grain.remaining <= 0 || grain.y >= this._height) continue;

      this._snowSpray[active++] = grain;
      ctx.globalAlpha = grain.remaining / grain.duration;
      ctx.beginPath();
      ctx.arc(grain.x, grain.y, grain.radius, 0, 2 * Math.PI);
      ctx.fill();
    }
    this._snowSpray.length = active;
    ctx.globalAlpha = 1;
  }

  _drawShoveler() {
    const ctx = this._ctx;
    const { progress, scoop } = this._shoveler;
    const direction = progress < 1 ? 1 : -1;
    const blade = this._bladeX(progress);
    const gait = progress * (this._width + 2 * SHOVEL_MARGIN) / 5;
    const stride = Math.sin(gait);
    const stepLift = Math.cos(gait);
    const lift = Math.sin(Math.PI * scoop / SHOVEL_SCOOP_SECONDS);
    const bob = Math.abs(stride) * 1.5 + lift * 2;
    const lean = 1.8 + lift * 1.4;
    const shovelY = Math.max(-35, -this.getSnowDepth(blade)) - lift * 10;
    const handleX = 5 + lean;
    const handleY = -24 - bob;
    const handX = (handleX + 21) / 2;
    const handY = (handleY + shovelY - 2) / 2;

    const ellipse = (x, y, rx, ry, color) => {
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI);
      ctx.fillStyle = color;
      ctx.fill();
    };
    const stroke = (points, width, color) => {
      ctx.beginPath();
      ctx.moveTo(...points[0]);
      for (const point of points.slice(1)) ctx.lineTo(...point);
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    };

    ctx.save();
    ctx.translate(blade - 22 * direction, this._height - 2);
    ctx.scale(direction, 1);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ellipse(2, 0, 14, 2, "rgba(31, 54, 72, .24)");
    const backFoot = -5 + stride * 6;
    const frontFoot = 2 - stride * 6;
    const backY = -3 - Math.max(0, stepLift) * 5;
    const frontY = -3 - Math.max(0, -stepLift) * 5;
    stroke([[-4, -15 - bob], [backFoot + 2, -9], [backFoot, backY]], 5.5, "#354658");
    stroke([[backFoot - 1, backY], [backFoot + 4, backY]], 4, "#252f3b");
    stroke([[3, -15 - bob], [frontFoot + 2, -9], [frontFoot, frontY]], 5.5, "#546b83");
    stroke([[frontFoot - 1, frontY], [frontFoot + 4, frontY]], 4, "#252f3b");

    ellipse(lean - 1, -22 - bob, 8, 11, "#8c3c39");
    ellipse(lean + 1, -24 - bob, 7, 9, "#bf5a46");
    ellipse(lean + 5, -39 - bob, 6, 7, "#f5cfac");
    ellipse(lean + 3, -44 - bob, 8, 5, "#a6453b");
    ellipse(lean - 1, -48 - bob, 2.5, 2.5, "#edf5ff");
    stroke([[lean - 3, -41 - bob], [lean + 10, -41 - bob]], 3, "#e07f60");
    stroke([[lean - 2, -33 - bob], [lean + 8, -33 - bob]], 4, "#dfb565");
    stroke([[lean - 1, -33 - bob], [-5, -31 - bob], [-10 - stride, -28 + stepLift * 2]], 3, "#dfb565");

    stroke([[handleX, handleY], [21, shovelY - 2]], 2.5, "#b98354");
    stroke([[4 + lean, -28 - bob], [9 + lean, -21 - bob], [handX, handY]], 4.5, "#a3453b");
    ellipse(handX, handY, 2.4, 2.4, "#364a5f");
    ctx.beginPath();
    ctx.moveTo(18, shovelY - 4);
    ctx.lineTo(27, shovelY - 2);
    ctx.lineTo(25, shovelY + 1);
    ctx.lineTo(20, shovelY + 1);
    ctx.closePath();
    ctx.fillStyle = "#88aabd";
    ctx.fill();
    ctx.restore();
  }

  _landOnSnow(particle, heightLimit) {
    const bottom = particle.y + particle.radius;
    if (bottom < this._height - heightLimit || particle.x < 0 || particle.x > this._width) {
      return false;
    }

    if (bottom < this._height - this.getSnowDepth(particle.x)) return false;

    const depths = this._snowDepths;
    const last = depths.length - 1;
    const position = particle.x / this._width * last;
    // Keep the deposition width as the surface gains finer sampling points.
    const radius = last / (SNOW_PROFILE.length - 1);
    const first = Math.max(0, Math.ceil(position - radius));
    const end = Math.min(last, Math.floor(position + radius));
    const amount = particle.radius * this._config.accumulation.rate;
    for (let index = first; index <= end; index++) {
      const weight = 1 - smoothstep(Math.abs(index - position) / radius);
      depths[index] = Math.min(heightLimit * this._snowProfile[index], depths[index] + amount * weight);
    }
    return true;
  }

  _drawSnow() {
    const depths = this._snowDepths;
    const ctx = this._ctx;
    const step = this._width / (depths.length - 1);
    ctx.beginPath();
    ctx.moveTo(0, this._height - depths[0]);
    for (let index = 0; index < depths.length - 1; index++) {
      const left = index * step;
      const right = (index + 1) * step;
      const y = this._height - depths[index];
      const nextY = this._height - depths[index + 1];
      ctx.bezierCurveTo(left + step / 3, y, right - step / 3, nextY, right, nextY);
    }
    ctx.lineTo(this._width, this._height);
    ctx.lineTo(0, this._height);
    ctx.closePath();
    ctx.fillStyle = "#edf5ff";
    ctx.fill();
  }
}

if (!customElements.get("seasonal-canvas")) {
  customElements.define(
    "seasonal-canvas",
    SeasonalCanvas
  );
  console.info(`Seasonal Canvas Animation Engine v${VERSION} loaded`);
}
