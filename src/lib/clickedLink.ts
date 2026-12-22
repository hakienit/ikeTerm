/**
 * The link a click lands on in rendered outside HTML: an HTML or SVG `a`, an image map's `area`, or a MathML element
 * with `href` (WebKit follows it). Its default is stopped whatever the address, so no link navigates the app's own page.
 * Returns the address ("" for a link without one), or null when the click is not on a link.
 */
export function takeLink(e: { target: unknown; preventDefault(): void }): string | null {
  const a = (e.target as Element).closest("a, area, math[href], math [href]");
  if (!a) return null;
  e.preventDefault();
  return a.getAttribute("href") ?? a.getAttribute("xlink:href") ?? "";
}
