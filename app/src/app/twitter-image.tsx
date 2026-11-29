import OpenGraphImage from "./opengraph-image";

// Same picture as the Open Graph image, for X/Twitter cards.
export const alt = "Şeffaf Apartman: apartment dues in a Solana vault no single person can open";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function TwitterImage() {
  return OpenGraphImage();
}
