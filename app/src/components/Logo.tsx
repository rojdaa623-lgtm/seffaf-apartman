/** Şeffaf Apartman mark: a building with a check mark (approved by the residents). */
export default function Logo({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <rect width="40" height="40" rx="10" fill="#047857" />
      <path d="M10 18 L20 10 L30 18 V30 H10 Z" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M15.5 23.5 l3 3 l6 -6.5" fill="none" stroke="#a7f3d0" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
