/**
 * Studio des tutoriels vidéo KasoCaisse (format vertical 1080×1920).
 *
 * Un tutoriel est une suite d'étapes : un texte dit à voix haute (`say`), un sous-titre court (`caption`) et
 * l'action jouée dans l'application (`run`). Le studio pilote un vrai navigateur au format téléphone, filme
 * l'écran image par image, ajoute un doigt animé et les sous-titres, puis monte la vidéo avec ffmpeg.
 * Si la voix d'une étape existe (audio/<id>/NN.*), la durée de l'étape suit la voix ; sinon elle est estimée.
 */
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createDemoCompany } from "./demo.mjs";

/** Playwright installé sur la machine (NODE_PATH) en priorité, sinon celui du projet. */
function loadPlaywright() {
  for (const dir of (process.env.NODE_PATH || "").split(path.delimiter).filter(Boolean)) {
    try { return createRequire(path.join(dir, "noop.js"))("playwright"); } catch { /* suivant */ }
  }
  return createRequire(import.meta.url)("playwright");
}
const { chromium } = loadPlaywright();

export const ROOT = path.dirname(new URL(import.meta.url).pathname);
const VIEWPORT = { width: 360, height: 640 };
const SCALE = 3; // 360×640 × 3 = 1080×1920
const AUDIO_EXT = [".m4a", ".mp3", ".ogg", ".opus", ".wav", ".aac", ".webm"];
const BRAND = "#0f6e73";

/** Durée estimée d'une phrase dite posément (≈ 2,4 mots par seconde). */
export function estimateSeconds(text) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean).length;
  return words ? words / 2.4 + 0.4 : 0;
}

export const segmentName = index => String(index + 1).padStart(2, "0");

function audioFor(id, index) {
  const dir = path.join(ROOT, "audio", id);
  for (const ext of AUDIO_EXT) {
    const file = path.join(dir, segmentName(index) + ext);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

function mediaSeconds(file) {
  const out = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", file]).toString().trim();
  return Number(out) || 0;
}

/** Calque du tutoriel injecté dans chaque page : doigt, anneau autour de la cible, sous-titre. */
function overlayScript(brand) {
  const install = () => {
    if (document.getElementById("tuto-layer")) return;
    const css = document.createElement("style");
    css.textContent = `
      #tuto-layer{position:fixed;inset:0;pointer-events:none;z-index:2147483647;font-family:Inter,system-ui,sans-serif}
      #tuto-finger{position:fixed;left:0;top:0;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;background:rgba(255,255,255,.55);border:3px solid ${brand};box-shadow:0 4px 14px rgba(0,0,0,.28);opacity:0;transition:transform .55s cubic-bezier(.4,0,.2,1),opacity .25s;will-change:transform}
      #tuto-finger.press{animation:tuto-press .32s ease}
      @keyframes tuto-press{50%{scale:.72;background:rgba(15,110,115,.45)}}
      .tuto-ripple{position:fixed;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:3px solid ${brand};animation:tuto-ripple .6s ease-out forwards}
      @keyframes tuto-ripple{to{transform:scale(2.6);opacity:0}}
      #tuto-ring{position:fixed;border:3px solid ${brand};border-radius:12px;box-shadow:0 0 0 4px rgba(15,110,115,.18);opacity:0;transition:opacity .25s, all .35s ease}
      #tuto-caption{position:fixed;left:12px;right:12px;padding:12px 14px 13px;border-radius:16px;background:rgba(17,24,39,.92);color:#fff;box-shadow:0 10px 30px rgba(0,0,0,.3);opacity:0;transform:translateY(8px);transition:opacity .3s, transform .3s, top .3s, bottom .3s}
      #tuto-caption.on{opacity:1;transform:none}
      #tuto-caption .k{display:block;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#7dd3d8;margin-bottom:3px}
      #tuto-caption .t{display:block;font-size:17px;line-height:1.3;font-weight:650}`;
    const layer = document.createElement("div");
    layer.id = "tuto-layer";
    layer.innerHTML = '<div id="tuto-ring"></div><div id="tuto-caption"><span class="k"></span><span class="t"></span></div><div id="tuto-finger"></div>';
    document.documentElement.append(css, layer);
    const state = window.__tutoState;
    if (state) window.__tuto.caption(state.kicker, state.text, state.place);
  };
  window.__tuto = {
    install,
    caption(kicker, text, place) {
      install();
      window.__tutoState = { kicker, text, place };
      const box = document.getElementById("tuto-caption");
      if (!text) { box.classList.remove("on"); return; }
      box.querySelector(".k").textContent = kicker || "";
      box.querySelector(".t").textContent = text;
      box.style.top = place === "top" ? "74px" : "auto";
      box.style.bottom = place === "top" ? "auto" : "84px";
      box.classList.add("on");
    },
    finger(x, y, visible = true) { install(); const f = document.getElementById("tuto-finger"); f.style.opacity = visible ? "1" : "0"; f.style.transform = `translate(${x}px, ${y}px)`; },
    press(x, y) {
      const f = document.getElementById("tuto-finger"); f.classList.remove("press"); void f.offsetWidth; f.classList.add("press");
      const r = document.createElement("div"); r.className = "tuto-ripple"; r.style.left = x + "px"; r.style.top = y + "px"; document.getElementById("tuto-layer").append(r); setTimeout(() => r.remove(), 700);
    },
    ring(rect) {
      install(); const ring = document.getElementById("tuto-ring");
      if (!rect) { ring.style.opacity = "0"; return; }
      Object.assign(ring.style, { left: rect.x - 5 + "px", top: rect.y - 5 + "px", width: rect.width + 10 + "px", height: rect.height + 10 + "px", opacity: "1" });
    },
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", install); else install();
}

/** Carte d'ouverture ou de fin, aux couleurs de KasoCaisse. */
function cardHtml({ kicker, title, subtitle, footer }) {
  const esc = value => String(value ?? "").replace(/[&<>"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
    html,body{margin:0;height:100%;font-family:Inter,system-ui,sans-serif}
    body{display:flex;flex-direction:column;justify-content:center;padding:0 30px;background:radial-gradient(120% 70% at 20% 0%,#1b8a90 0%,${BRAND} 45%,#0a4c50 100%);color:#fff;box-sizing:border-box}
    .logo{display:flex;align-items:center;gap:10px;font-weight:800;font-size:22px;letter-spacing:-.01em;position:absolute;top:44px;left:30px}
    .mark{width:40px;height:40px;border-radius:12px;background:#fff;display:grid;place-items:center}
    .k{font-size:13px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#a7e9ec}
    h1{font-size:38px;line-height:1.08;margin:12px 0 14px;font-weight:800;letter-spacing:-.02em}
    p{font-size:18px;line-height:1.4;margin:0;color:#e2f5f6}
    .f{position:absolute;bottom:46px;left:30px;right:30px;font-size:14px;color:#bfe9eb}
    .in{animation:in .7s cubic-bezier(.2,.7,.2,1) both}.d1{animation-delay:.12s}.d2{animation-delay:.24s}
    @keyframes in{from{opacity:0;transform:translateY(18px)}}
  </style></head><body>
    <div class="logo in"><span class="mark"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${BRAND}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/></svg></span>KasoCaisse</div>
    <div class="k in">${esc(kicker)}</div><h1 class="in d1">${esc(title)}</h1><p class="in d2">${esc(subtitle)}</p>
    ${footer ? `<div class="f in d2">${esc(footer)}</div>` : ""}
  </body></html>`;
}

/** Outils donnés aux étapes d'un tutoriel. */
class Director {
  constructor(page, base) { this.page = page; this.base = base; this.finger = { x: VIEWPORT.width * 0.62, y: VIEWPORT.height * 0.72 }; this.place = "bottom"; }
  wait(ms) { return this.page.waitForTimeout(ms); }
  async goto(route) { await this.page.goto(this.base + route); await this.page.waitForLoadState("networkidle").catch(() => {}); await this.wait(700); await this.page.evaluate(() => window.__tuto?.install()); }
  /** Premier élément visible (certains libellés existent aussi dans le menu latéral caché). */
  async visible(locator, timeout = 8000) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      const count = await locator.count();
      for (let i = 0; i < count; i++) if (await locator.nth(i).isVisible()) return locator.nth(i);
      await this.wait(200);
    }
    throw new Error("Élément introuvable à l'écran.");
  }
  async box(locator) {
    locator = await this.visible(locator);
    await locator.scrollIntoViewIfNeeded().catch(() => {});
    await this.wait(250);
    const box = await locator.boundingBox();
    if (!box) throw new Error("Élément introuvable à l'écran.");
    return box;
  }
  /** Sous-titre en haut si la cible est en bas de l'écran, sinon en bas. */
  async placeFor(box) {
    const place = box.y + box.height / 2 > VIEWPORT.height * 0.5 ? "top" : "bottom";
    if (place !== this.place) { this.place = place; await this.page.evaluate(([p]) => { const s = window.__tutoState; if (s) window.__tuto.caption(s.kicker, s.text, p); }, [place]); }
  }
  async moveTo(box) {
    const x = box.x + Math.min(box.width / 2, 60), y = box.y + box.height / 2;
    await this.placeFor(box);
    await this.page.evaluate(([x, y]) => window.__tuto.finger(x, y, true), [x, y]);
    await this.page.evaluate(rect => window.__tuto.ring(rect), { x: box.x, y: box.y, width: box.width, height: box.height });
    this.finger = { x, y };
    await this.wait(650);
    return { x, y };
  }
  /** Montre l'élément (anneau), sans toucher. */
  async point(locator, ms = 900) { await this.moveTo(await this.box(locator)); await this.wait(ms); await this.page.evaluate(() => window.__tuto.ring(null)); }
  /** Touche un élément : le doigt s'y déplace, appuie, puis l'action est faite. */
  async tap(locator, { pause = 250 } = {}) {
    const target = await this.visible(locator);
    const { x, y } = await this.moveTo(await this.box(target));
    await this.page.evaluate(([x, y]) => window.__tuto.press(x, y), [x, y]);
    await this.wait(180);
    await target.click();
    await this.page.evaluate(() => window.__tuto.ring(null));
    await this.wait(pause + 300);
  }
  /** Saisie lettre par lettre dans un champ. */
  async type(locator, text, { delay = 70 } = {}) {
    await this.tap(locator, { pause: 0 });
    // Le doigt s'écarte pour laisser voir le texte saisi.
    await this.page.evaluate(() => window.__tuto.finger(0, 0, false));
    const target = await this.visible(locator);
    await target.fill("");
    await target.pressSequentially(String(text), { delay });
    await this.wait(350);
  }
  /** Liste déroulante (combobox) puis choix d'une option. */
  async choose(combobox, option) {
    await this.tap(combobox, { pause: 200 });
    await this.tap(this.page.getByRole("option", { name: option }), { pause: 200 });
  }
  async hideFinger() { await this.page.evaluate(() => { window.__tuto.finger(0, 0, false); window.__tuto.ring(null); }); }
  /** Fait défiler doucement jusqu'à l'élément. */
  async scrollTo(locator) {
    await (await this.visible(locator)).evaluate(el => el.scrollIntoView({ behavior: "smooth", block: "center" }));
    await this.wait(900);
  }
}

/** Joue un tutoriel et produit la vidéo. Renvoie le chemin du MP4 et le minutage. */
export async function renderTutorial(tutorial, { base, outDir, captions = false }) {
  const workDir = path.join(outDir, tutorial.id);
  const framesDir = path.join(workDir, "frames");
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(framesDir, { recursive: true });

  const steps = tutorial.steps;
  const plan = steps.map((step, index) => {
    const audio = audioFor(tutorial.id, index);
    return { ...step, audio, voiceSeconds: audio ? mediaSeconds(audio) : estimateSeconds(step.say) };
  });

  const browser = await chromium.launch({ args: [`--force-device-scale-factor=${SCALE}`], ...(process.env.TUTO_CHROMIUM ? { executablePath: process.env.TUTO_CHROMIUM } : {}) });
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: SCALE, isMobile: true, hasTouch: true, locale: "fr-FR", timezoneId: "Africa/Ouagadougou" });
  await context.addInitScript(overlayScript, BRAND);
  await createDemoCompany(context, base, tutorial.demo ?? {});
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  if (tutorial.prepare) await tutorial.prepare({ context, page, base });

  // Capture image par image (Chrome ne renvoie une image que lorsque l'écran change).
  const cdp = await context.newCDPSession(page);
  const frames = [];
  let recording = false, t0 = 0, pending = Promise.resolve();
  cdp.on("Page.screencastFrame", frame => {
    cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => {});
    if (!recording) return;
    const at = Date.now() - t0;
    const file = path.join(framesDir, String(frames.length).padStart(6, "0") + ".jpg");
    frames.push({ file, at });
    pending = pending.then(() => fs.promises.writeFile(file, Buffer.from(frame.data, "base64")));
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: VIEWPORT.width * SCALE, maxHeight: VIEWPORT.height * SCALE });

  const director = new Director(page, base);
  const timeline = [];
  const total = steps.filter(step => step.kind !== "card").length;
  let stepNumber = 0;
  // Carte d'ouverture avant le début de l'enregistrement, pour ne pas filmer l'écran blanc.
  const first = plan[0];
  if (first.kind === "card") { await page.setContent(cardHtml(first.card)); await page.waitForTimeout(150); }
  recording = true; t0 = Date.now();
  for (const [index, step] of plan.entries()) {
    const start = Date.now() - t0;
    if (step.kind === "card") {
      if (index > 0) await page.setContent(cardHtml(step.card));
      await page.waitForTimeout(Math.max(step.minSeconds ?? 2.6, step.voiceSeconds + 0.6) * 1000);
      if (step.then) await director.goto(step.then);
    } else {
      stepNumber += 1;
      // Sous-titres désactivés par défaut : lire et suivre le doigt en même temps est trop chargé ; la voix explique.
      if (captions) await page.evaluate(([k, t, p]) => window.__tuto.caption(k, t, p), [`Étape ${stepNumber} / ${total}`, step.caption, director.place]);
      await page.waitForTimeout((step.lead ?? 0.5) * 1000);
      if (step.run) {
        try { await step.run(director); }
        catch (error) {
          await page.screenshot({ path: path.join(workDir, "erreur.png") }).catch(() => {});
          await browser.close();
          throw new Error(`Étape ${segmentName(index)} (« ${step.caption} ») : ${error.message.split("\n")[0]} — capture : ${path.join(workDir, "erreur.png")}`);
        }
      }
      const elapsed = (Date.now() - t0 - start) / 1000;
      const remaining = Math.max(step.hold ?? 0.9, step.voiceSeconds + 0.5 - elapsed);
      await page.waitForTimeout(remaining * 1000);
    }
    timeline.push({ index, segment: segmentName(index), start: start / 1000, end: (Date.now() - t0) / 1000, audio: step.audio ? path.basename(step.audio) : null });
  }
  const end = Date.now() - t0;
  recording = false;
  await cdp.send("Page.stopScreencast").catch(() => {});
  await pending;
  await browser.close();
  if (!frames.length) throw new Error("Aucune image capturée.");

  // Montage : chaque image dure jusqu'à la suivante ; 30 images/s ; voix posées au début de leur étape.
  const list = frames.map((frame, i) => `file '${frame.file}'\nduration ${(((frames[i + 1]?.at ?? end) - frame.at) / 1000).toFixed(3)}`);
  list.push(`file '${frames.at(-1).file}'`);
  const listFile = path.join(workDir, "frames.txt");
  fs.writeFileSync(listFile, list.join("\n") + "\n");
  const output = path.join(outDir, `${tutorial.id}.mp4`);
  const voices = timeline.filter(item => plan[item.index].audio);
  const args = ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", listFile];
  for (const item of voices) args.push("-i", plan[item.index].audio);
  const video = "[0:v]fps=30,scale=1080:1920:flags=lanczos,format=yuv420p[v]";
  let audio;
  if (voices.length) {
    const parts = voices.map((item, i) => `[${i + 1}:a]aresample=48000,adelay=${Math.round(item.start * 1000 + 150)}:all=1[a${i}]`);
    audio = `${parts.join(";")};${voices.map((_, i) => `[a${i}]`).join("")}amix=inputs=${voices.length}:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11,apad[a]`;
  } else {
    args.push("-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");
    audio = "[1:a]anull[a]";
  }
  args.push("-filter_complex", `${video};${audio}`, "-map", "[v]", "-map", "[a]", "-t", (end / 1000).toFixed(2),
    "-c:v", "libx264", "-preset", "medium", "-crf", "21", "-profile:v", "high", "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-movflags", "+faststart", output);
  execFileSync("ffmpeg", args, { stdio: "inherit" });
  fs.writeFileSync(path.join(workDir, "timeline.json"), JSON.stringify({ id: tutorial.id, seconds: end / 1000, frames: frames.length, steps: timeline, errors }, null, 2));
  return { output, seconds: end / 1000, frames: frames.length, timeline, errors, voiced: voices.length, segments: plan.length };
}

/** Texte à enregistrer : un fichier audio par segment, avec la durée visée. */
export function narrationSheet(tutorial) {
  const lines = [
    `# ${tutorial.title} — texte à enregistrer`,
    "",
    `Un fichier audio par segment, nommé comme indiqué (01.m4a, 02.m4a…), à déposer dans \`tutorials/audio/${tutorial.id}/\`.`,
    "Parlez calmement ; laissez une demi-seconde de silence au début et à la fin. La vidéo s'adapte à la durée de chaque enregistrement.",
    "",
  ];
  tutorial.steps.forEach((step, index) => {
    const what = step.kind === "card" ? (index === 0 ? "Ouverture" : "Conclusion") : `Écran : ${step.caption}`;
    lines.push(`## ${segmentName(index)} — ${what}`, "", `> ${step.say}`, "", `_Environ ${Math.round(estimateSeconds(step.say))} s._`, "");
  });
  return lines.join("\n");
}
