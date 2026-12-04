import type { Metadata } from "next";
import "@fontsource/source-serif-4/400.css";
import "@fontsource/source-serif-4/600.css";
import "@fontsource/source-serif-4/400-italic.css";
import "@fontsource/noto-serif-sc/600.css";
import "@fontsource/noto-serif-sc/900.css";
import "@fontsource/noto-serif-tc/600.css";
import "@fontsource/noto-serif-tc/900.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
// The site's tokens and components' CSS, shared as is; slides.css only adds the deck canvas.
import "../../web/app/globals.css";
import "./slides.css";

export const metadata: Metadata = { title: "AI Freedom Benchmark · slides" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
