import { ImageResponse } from "next/og";

// Home-screen icon for iOS: the same mark on a full-bleed square.
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <svg width="180" height="180" viewBox="0 0 40 40">
        <rect width="40" height="40" fill="#047857" />
        <path d="M10 18 L20 10 L30 18 V30 H10 Z" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinejoin="round" />
        <path d="M15.5 23.5 l3 3 l6 -6.5" fill="none" stroke="#a7f3d0" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
    size,
  );
}
