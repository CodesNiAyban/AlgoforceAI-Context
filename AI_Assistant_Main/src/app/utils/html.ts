import he from "he";

/**
 * Strip *real* HTML tags but keep “pseudo-tags” like <ACCOUNT>.
 * 1. Remove tags whose name starts with a lowercase letter (p, strong, …).
 * 2. Decode entities (&lt; → <, &amp; → &).
 * 3. Collapse consecutive whitespace.
 */
export function htmlToPlainText(html: string): string {
  // 1) Kill real markup tags
  let txt = html.replace(/<\/?[a-z][^>]*>/g, " ");
  // 2) Decode entities
  txt = he.decode(txt);
  // 3) Normalise whitespace
  return txt.replace(/\s+/g, " ").trim();
}

/** Minimal helper – encode < and > so we can search both forms */
export function htmlEncode(str: string): string {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
