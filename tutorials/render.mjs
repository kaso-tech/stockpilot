#!/usr/bin/env node
/**
 * Tournage des tutoriels.
 *   node tutorials/render.mjs [id…] [--base http://127.0.0.1:4190] [--textes] [--sous-titres]
 * Sans id : tous les tutoriels. --textes : écrit seulement les textes à enregistrer.
 * --sous-titres : affiche le texte de chaque étape à l'écran (désactivé par défaut, la voix suffit).
 * L'application doit tourner à l'adresse --base (une base de test : chaque tournage crée une entreprise de démo).
 */
import fs from "node:fs";
import path from "node:path";
import { ROOT, narrationSheet, renderTutorial } from "./studio.mjs";
import { TUTORIALS } from "./videos/index.mjs";

const args = process.argv.slice(2);
const baseIndex = args.indexOf("--base");
const base = baseIndex >= 0 ? args[baseIndex + 1] : process.env.TUTO_BASE || "http://127.0.0.1:4190";
const onlyTexts = args.includes("--textes");
const captions = args.includes("--sous-titres");
const ids = args.filter((arg, i) => !arg.startsWith("--") && args[i - 1] !== "--base");
const chosen = ids.length ? ids.map(id => TUTORIALS.find(item => item.id === id) ?? (() => { throw new Error(`Tutoriel inconnu : ${id}`); })()) : TUTORIALS;

const outDir = path.join(ROOT, "out");
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(path.join(ROOT, "textes"), { recursive: true });

for (const tutorial of chosen) {
  fs.writeFileSync(path.join(ROOT, "textes", `${tutorial.id}.md`), narrationSheet(tutorial));
  if (onlyTexts) { console.log(`Texte : textes/${tutorial.id}.md`); continue; }
  console.log(`Tournage : ${tutorial.title}…`);
  const result = await renderTutorial(tutorial, { base, outDir, captions });
  console.log(`  ${path.relative(process.cwd(), result.output)} · ${result.seconds.toFixed(1)} s · ${result.frames} images · voix ${result.voiced}/${result.segments}${result.errors.length ? ` · erreurs page : ${result.errors.join(" | ")}` : ""}`);
}
