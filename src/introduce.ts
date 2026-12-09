import "./introduce.css";

const DEMO_LABELS = {
  write: "手描きとMarkdownのデモ",
  rewind: "全消去と時間巻き戻りのデモ",
} as const;

type DemoName = keyof typeof DEMO_LABELS;

function isDemoName(value: string): value is DemoName {
  return Object.hasOwn(DEMO_LABELS, value);
}

interface DemoController {
  name: DemoName;
  video: HTMLVideoElement;
  toggleBtn: HTMLButtonElement | null;
  appliedTheme: "light" | "dark";
  userPaused: boolean;
}

const controllers: DemoController[] = [];
for (const video of document.querySelectorAll<HTMLVideoElement>("video[data-demo]")) {
  const rawName = video.dataset.demo ?? "";
  if (!isDemoName(rawName)) continue;
  const toggleBtn = document.querySelector<HTMLButtonElement>(`button[data-playback-toggle="${rawName}"]`);
  controllers.push({
    name: rawName,
    video,
    toggleBtn,
    appliedTheme: "light",
    userPaused: false,
  });
}

function syncButtonState(ctrl: DemoController): void {
  if (!ctrl.toggleBtn) return;
  const paused = ctrl.video.paused;
  const baseLabel = DEMO_LABELS[ctrl.name];
  const actionLabel = paused ? "再生" : "一時停止";
  ctrl.toggleBtn.dataset.state = paused ? "paused" : "playing";
  ctrl.toggleBtn.setAttribute("aria-label", `${baseLabel}を${actionLabel}`);
  const textEl = ctrl.toggleBtn.querySelector<HTMLSpanElement>(".demo-playback-text");
  if (textEl) textEl.textContent = actionLabel;
}

function tryPlayVideo(ctrl: DemoController): void {
  void ctrl.video.play().catch(() => {
    syncButtonState(ctrl);
  });
}

function applyThemeToVideo(ctrl: DemoController, dark: boolean, reducedMotion: boolean): void {
  const nextTheme: "light" | "dark" = dark ? "dark" : "light";
  if (ctrl.appliedTheme === nextTheme) return;
  ctrl.appliedTheme = nextTheme;

  const shouldPlay = !ctrl.userPaused && !reducedMotion;
  const base = `/introduce/${ctrl.name}-${nextTheme}`;
  ctrl.video.poster = `${base}-poster.webp`;

  const webm = ctrl.video.querySelector<HTMLSourceElement>('source[type="video/webm"]');
  const mp4 = ctrl.video.querySelector<HTMLSourceElement>('source[type="video/mp4"]');
  if (webm) webm.src = `${base}.webm`;
  if (mp4) mp4.src = `${base}.mp4`;

  ctrl.video.load();
  if (shouldPlay) {
    tryPlayVideo(ctrl);
  } else {
    syncButtonState(ctrl);
  }
}

function applyReducedMotion(prefersReducedMotion: boolean): void {
  for (const ctrl of controllers) {
    if (prefersReducedMotion) {
      ctrl.video.removeAttribute("autoplay");
      ctrl.video.pause();
    } else if (!ctrl.userPaused) {
      tryPlayVideo(ctrl);
    }
    syncButtonState(ctrl);
  }
}

const darkQuery = window.matchMedia?.("(prefers-color-scheme: dark)");
const reducedMotionQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)");

for (const ctrl of controllers) {
  ctrl.video.addEventListener("play", () => syncButtonState(ctrl));
  ctrl.video.addEventListener("pause", () => syncButtonState(ctrl));

  ctrl.toggleBtn?.addEventListener("click", () => {
    if (ctrl.video.paused) {
      ctrl.userPaused = false;
      tryPlayVideo(ctrl);
    } else {
      ctrl.userPaused = true;
      ctrl.video.pause();
    }
    syncButtonState(ctrl);
  });
}

const initialReducedMotion = reducedMotionQuery?.matches ?? false;
const initialDark = darkQuery?.matches ?? false;

// 視差・自動再生抑制が有効な場合は、ダークソース切替の load() より先に autoplay を外す。
applyReducedMotion(initialReducedMotion);
for (const ctrl of controllers) {
  applyThemeToVideo(ctrl, initialDark, initialReducedMotion);
  syncButtonState(ctrl);
}

darkQuery?.addEventListener("change", (ev) => {
  const reduced = reducedMotionQuery?.matches ?? false;
  for (const ctrl of controllers) {
    applyThemeToVideo(ctrl, ev.matches, reduced);
  }
});

reducedMotionQuery?.addEventListener("change", (ev) => {
  applyReducedMotion(ev.matches);
});
