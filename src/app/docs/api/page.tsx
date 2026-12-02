import { permanentRedirect } from "next/navigation";
import { defaultLocale } from "@/lib/i18n/messages";

/** Redirect bare /docs/api into the main app shell under the default locale. */
export default function ApiDocsRedirectPage() {
  permanentRedirect(`/${defaultLocale}/docs/api`);
}
