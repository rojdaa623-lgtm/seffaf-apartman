import { ImageResponse } from "next/og";

// Browser-tab icon: the Şeffaf Apartman mark (a building with a check mark), same as the header logo.
export const size = { width: 64, height: 64 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <svg width="64" height="64" viewBox="0 0 40 40">
        <rect width="40" height="40" rx="10" fill="#047857" />
        <path d="M10 18 L20 10 L30 18 V30 H10 Z" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinejoin="round" />
        <path d="M15.5 23.5 l3 3 l6 -6.5" fill="none" stroke="#a7f3d0" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
    size,
  );
}
