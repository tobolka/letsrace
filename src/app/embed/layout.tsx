import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { getSiteUrl, SITE_NAME } from "@/lib/seo";
import "@/app/globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(getSiteUrl()),
  title: SITE_NAME,
  robots: { index: false, follow: true },
};

/** Minimal standalone HTML layout for embeddable iframe widgets. */
export default function EmbedLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="cs" className={`${GeistSans.className} ${GeistSans.variable}`}>
      <body className="m-0 bg-transparent font-sans antialiased">{children}</body>
    </html>
  );
}
