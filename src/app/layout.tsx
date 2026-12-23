import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";
import RegisterSW from "@/components/RegisterSW";

const display = Bricolage_Grotesque({
  subsets: ["latin"],
  variable: "--gf-display",
  display: "swap",
});

const mono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--gf-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "AgusConversion — reprographie numérique",
  description:
    "Déposez un fichier, choisissez le format de sortie, récupérez le résultat. Word, PowerPoint, Excel, images, texte et audio en vidéo convertis côté serveur.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "AgusConversion",
  },
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon.svg", sizes: "any", type: "image/svg+xml" },
    ],
    apple: "/icon-192.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#111a3a",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fr" className={`${display.variable} ${mono.variable}`}>
      <body className="min-h-dvh bg-paper text-ink font-sans antialiased">
        {children}
        <RegisterSW />
      </body>
    </html>
  );
}
