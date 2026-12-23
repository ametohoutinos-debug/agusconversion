# AgusConversion

Outil web de conversion de fichiers : on dépose un fichier, on choisit le format de
sortie proposé **pour ce type précis de fichier**, on récupère le résultat
(individuellement ou en ZIP pour plusieurs fichiers).

Interface en français, adaptée au mobile, installable (PWA).

---

## 1. Installation et structure du projet

### Prérequis

| Outil | Rôle | Vérification |
| --- | --- | --- |
| Node.js ≥ 20 | serveur Next.js | `node -v` |
| LibreOffice | Office → PDF | `soffice --version` |
| FFmpeg | audio / vidéo | `ffmpeg -version` |
| Poppler | PDF → images et texte | `pdftoppm -v` |

### Commandes

```bash
# dépendances JavaScript
npm install

# base de données (table « conversions »)

# développement
npm run dev            # http://localhost:3000

# contrôle de types puis build de production
npx next typegen
npm exec tsc -- --noEmit --pretty false
npm run build && npm run start

# tout est empaqueté avec Docker (LibreOffice + FFmpeg + Poppler inclus)
docker compose up --build
```

### Arborescence

```
.
├── Dockerfile, docker-compose.yml     # déploiement
├── public/
│   ├── icon.svg, icon-192/512.png     # icônes PWA (marque dessinée en SVG)
│   ├── sw.js                          # service worker (cache de l'interface)
│   └── images/                        # matière de l'atelier (papier riso, plan de travail)
├── src/
│   ├── app/
│   │   ├── layout.tsx, manifest.ts    # métadonnées + PWA
│   │   └── api/
│   │       ├── convert/route.ts       # inspection (sans cible) et conversion (avec cible)
│   └── lib/
│       ├── formats.ts                 # détection réel type (octets) + catalogue des sorties
│       ├── guard.ts                   # 50 Mo, renommage, purge 1 h, limitation par IP
│       ├── tobuffer.ts
│       └── convert/
│           ├── index.ts               # répartiteur : entrée → moteur
│           ├── office.ts              # LibreOffice headless (+ verrou d'exécution)
│           ├── sheets.ts              # Excel / ODS / CSV → CSV, XLSX, PDF
│           ├── images.ts              # sharp + pdf-lib ; PDF → images (pdftoppm)
│           ├── docs.ts                # texte/HTML → PDF ; tableau → PDF
│           ├── frompdf.ts             # PDF → DOCX (pdftotext), PPTX (une image/page), XLSX
│           └── media.ts               # FFmpeg (audio et vidéo)
└── .atelier/uploads/                  # fichiers reçus, renommés, purgés après 1 h
```

---

## 2. Matrice des conversions

| Entrée détectée | Sorties proposées | Moteur |
| --- | --- | --- |
| Word (doc, docx, odt) | PDF | LibreOffice |
| PowerPoint (ppt, pptx, odp) | PDF | LibreOffice |
| Excel (xls, xlsx, ods) | PDF, CSV, XLSX | LibreOffice / SheetJS |
| CSV | PDF, CSV, XLSX | pdf-lib / SheetJS |
| Images (jpg, png, webp, gif, avif) | PDF, JPG, PNG, WebP | sharp + pdf-lib |
| PDF | DOCX, PPTX, XLSX, JPG, PNG | Poppler + docx/PptxGenJS/SheetJS |
| Texte, HTML | PDF | pdf-lib |
| Audio (mp3, wav, ogg, m4a…) | MP3, WAV, OGG, M4A | FFmpeg |
| Vidéo (mp4, webm, mov, mkv, avi) | MP4, WebM, MP3, WAV | FFmpeg |

La liste affichée est calculée **après détection des octets** : un fichier renommé
« photo.pdf » qui est en réalité un PNG sera traité en PNG.

---

## 3. Sécurité appliquée

- type réel vérifié sur les octets (signature, pas l'extension) ;
- 50 Mo maximum par fichier (réponse HTTP 413 explicite) ;
- fichier reçu écrit sous un identifiant aléatoire (jamais le nom d'origine) ;
- purge automatique des reçus après 1 heure ;
- 30 conversions / 10 minutes et par utilisateur, 4 conversions simultanées ;
- durées bornées : LibreOffice 90 s, FFmpeg 180 s, Poppler 60–120 s ;
  durée, état) et affiché en bas de page.
