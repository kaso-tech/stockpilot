# Tutoriels vidéo KasoCaisse

Vidéos courtes au format vertical (1080 × 1920, pour WhatsApp, TikTok, Facebook, Reels), tournées automatiquement dans
l'application : un doigt animé montre où toucher, votre voix explique, une carte ouvre et ferme la vidéo.
Pas de sous-titres par défaut (lire et suivre le doigt en même temps est trop chargé) ; `--sous-titres` les affiche,
par exemple pour une version à regarder sans le son.

Chaque tournage crée une **entreprise de démonstration neuve** (« Boutique Exemple », produits et clients fictifs) :
aucune donnée réelle n'apparaît à l'écran. Quand l'interface change, on relance le tournage : la vidéo est à jour.

## Tourner

L'application doit tourner sur une base **de test** (pas la production) :

```bash
node tutorials/render.mjs                      # tous les tutoriels
node tutorials/render.mjs premiere-vente       # un seul
node tutorials/render.mjs --base http://127.0.0.1:3000 vente-a-credit
node tutorials/render.mjs --textes             # seulement les textes à enregistrer
node tutorials/render.mjs --sous-titres        # avec le texte des étapes à l'écran
```

Les vidéos sortent dans `tutorials/out/<id>.mp4` (non versionné). Il faut `ffmpeg` et Playwright (Chromium).
`TUTO_CHROMIUM=/chemin/vers/chrome` permet d'indiquer un autre navigateur.

## Ajouter la voix

1. Ouvrez le texte du tutoriel : `tutorials/textes/<id>.md`. Il est découpé en segments numérotés.
2. Enregistrez **un fichier par segment** (téléphone, dictaphone, note vocale) : `01.m4a`, `02.m4a`…
   Formats acceptés : m4a, mp3, ogg, opus, wav, aac, webm.
3. Déposez-les dans `tutorials/audio/<id>/` puis relancez le tournage.

La durée de chaque étape suit la durée de son enregistrement : pas besoin de parler à un rythme précis.
Un segment sans enregistrement garde une durée estimée et reste muet.

Conseils : pièce calme, téléphone à 20 cm, une demi-seconde de silence au début et à la fin, ton souriant et posé.

## Écrire un tutoriel

Un tutoriel est un fichier de `tutorials/videos/`, ajouté à `videos/index.mjs` :

```js
export default {
  id: "mon-tutoriel",
  title: "Titre",
  demo: { products: true, customers: true, credit: false },   // données de démonstration
  steps: [
    { kind: "card", card: { kicker: "Tutoriel", title: "Titre", subtitle: "…" }, say: "Texte dit à l'ouverture", then: "/page" },
    { caption: "Sous-titre court", say: "Texte dit pendant l'étape", run: async t => { await t.tap(t.page.getByRole("button", { name: "…" })); } },
    { kind: "card", card: { kicker: "C'est fait !", title: "…", subtitle: "…" }, say: "Texte de conclusion" },
  ],
};
```

Outils disponibles dans `run` : `t.tap(élément)`, `t.type(champ, texte)`, `t.choose(liste, option)`, `t.point(élément)`
(montre sans toucher), `t.scrollTo(élément)`, `t.goto(chemin)`, `t.wait(ms)`, `t.hideFinger()`.
En cas d'échec, une capture de l'écran est enregistrée dans `tutorials/out/<id>/erreur.png`.
