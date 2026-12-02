import type { Metadata } from "next";
import { getSiteUrl, SITE_NAME } from "@/lib/seo";

export const metadata: Metadata = {
  metadataBase: new URL(getSiteUrl()),
  title: SITE_NAME,
  robots: { index: false, follow: true },
};

const EMBED_CSS = `
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;padding:0;background:transparent;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Inter,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
.lr-wrap{display:flex;flex-direction:column;justify-content:space-between;min-height:100vh;background:#ffffff;color:#1c1917}
.lr-wrap.lr-dark{background:#0c0a09;color:#f5f5f4}
.lr-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;border-bottom:1px solid #e7e5e4;background:#fafaf9}
.lr-dark .lr-head{border-bottom-color:#292524;background:#1c1917}
.lr-head-main{min-width:0;flex:1}
.lr-title{margin:0;font-size:14px;font-weight:600;line-height:1.3;letter-spacing:-0.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lr-tags{margin:2px 0 0;font-size:12px;line-height:1.35;color:#78716c;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lr-dark .lr-tags{color:#a8a29e}
.lr-brand{display:inline-flex;align-items:center;gap:6px;flex-shrink:0;font-size:12px;font-weight:600;color:#57534e;text-decoration:none}
.lr-brand:hover{color:#0c0a09}
.lr-dark .lr-brand{color:#d6d3d1}
.lr-dark .lr-brand:hover{color:#ffffff}
.lr-dot{display:inline-block;width:8px;height:8px;border-radius:9999px;background:#c81d25;flex-shrink:0}
.lr-dark .lr-dot{background:#e8323b}
.lr-list{list-style:none;margin:0;padding:0}
.lr-row{position:relative;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 16px 10px 20px;border-bottom:1px solid #f5f5f4;transition:background-color .12s ease}
.lr-row:last-child{border-bottom:none}
.lr-row:hover{background:#fafaf9}
.lr-dark .lr-row{border-bottom-color:#1c1917}
.lr-dark .lr-row:hover{background:#1c1917}
.lr-bar{position:absolute;top:8px;bottom:8px;left:6px;width:3px;border-radius:9999px}
.lr-row-main{min-width:0;flex:1}
.lr-name{display:block;font-size:14px;font-weight:500;line-height:1.35;color:#1c1917;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lr-name:hover{color:#c81d25;text-decoration:underline;text-underline-offset:2px}
.lr-dark .lr-name{color:#f5f5f4}
.lr-dark .lr-name:hover{color:#f87171}
.lr-meta{display:flex;align-items:center;gap:8px;margin-top:2px;font-size:12px;line-height:1.35;color:#78716c;min-width:0}
.lr-dark .lr-meta{color:#a8a29e}
.lr-date{flex-shrink:0;font-weight:500;font-variant-numeric:tabular-nums;color:#44403c}
.lr-dark .lr-date{color:#d6d3d1}
.lr-place{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lr-pill{flex-shrink:0;padding:2px 8px;border-radius:9999px;border:1px solid #e7e5e4;background:#fafaf9;color:#44403c;font-size:11px;font-weight:500;line-height:1.4}
.lr-dark .lr-pill{border-color:#292524;background:#1c1917;color:#d6d3d1}
.lr-empty{padding:36px 16px;text-align:center;font-size:14px;color:#78716c}
.lr-dark .lr-empty{color:#a8a29e}
.lr-foot{padding:10px 16px;border-top:1px solid #e7e5e4;background:#fafaf9}
.lr-dark .lr-foot{border-top-color:#292524;background:#1c1917}
.lr-foot-link{display:inline-flex;align-items:center;font-size:12px;font-weight:600;color:#c81d25;text-decoration:none}
.lr-foot-link:hover{text-decoration:underline;text-underline-offset:2px}
.lr-dark .lr-foot-link{color:#f87171}
`.trim();

/** Minimal standalone HTML layout for embeddable iframe widgets with self-contained CSS. */
export default function EmbedLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="cs">
      <head>
        <style dangerouslySetInnerHTML={{ __html: EMBED_CSS }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
