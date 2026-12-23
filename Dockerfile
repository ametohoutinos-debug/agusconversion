# ---------------------------------------------------------------
# AGUSCONVERSION — image de production
# LibreOffice (Office → PDF), FFmpeg (audio/vidéo), Poppler (PDF → images/texte)
# ---------------------------------------------------------------
FROM node:22-slim

ENV NEXT_TELEMETRY_DISABLED=1 \
    DEBIAN_FRONTEND=noninteractive \
    LANG=fr_FR.UTF-8

RUN apt-get update && apt-get install -y --no-install-recommends \
    libreoffice-core \
    libreoffice-writer \
    libreoffice-impress \
    libreoffice-draw \
    libreoffice-calc \
    ffmpeg \
    poppler-utils \
    ghostscript \
    qpdf \
    tesseract-ocr \
    tesseract-ocr-fra \
    fonts-liberation \
    fonts-dejavu-core \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
RUN npm install

COPY . .
RUN npm run build

ENV PORT=3000 HOSTNAME=0.0.0.0
EXPOSE 3000

# Les fichiers reçus sont écrits dans /app/.atelier et purgés après 1 heure.
CMD ["npm", "run", "start"]
