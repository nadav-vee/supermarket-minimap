import type { ReactNode } from 'react';

const icon = (children: ReactNode) =>
  function Icon({ size = 22 }: { size?: number }) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {children}
      </svg>
    );
  };

export const CartIcon = icon(<><path d="M2 3h3l2.6 12.2a1.5 1.5 0 0 0 1.5 1.2h8.6a1.5 1.5 0 0 0 1.5-1.2L21 7.5H6" /><circle cx="9.5" cy="20" r="1.4" /><circle cx="17.5" cy="20" r="1.4" /></>);
export const ClockIcon = icon(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>);
export const CheckIcon = icon(<path d="m5 12.5 4.5 4.5L19 7.5" strokeWidth="2.8" />);
export const UndoIcon = icon(<path d="M8 4 4 8l4 4M4 8h10a5.5 5.5 0 0 1 0 11H9" />);
export const MapIcon = icon(<path d="m9 4-6 2.5v13L9 17l6 3 6-2.5v-13L15 7 9 4Zm0 0v13m6-10v13" />);
export const CameraIcon = icon(<><path d="M4 8h3l1.6-2.5h6.8L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z" /><circle cx="12" cy="13" r="3.6" /></>);
export const WalkIcon = icon(<><circle cx="13" cy="4" r="1.6" /><path d="m9 21 2.5-6L9.5 12.5 11 8l-3.5 2L7 13m4-5 2.5 3 3 1M11.5 15l3 2 1 4" /></>);
export const PauseIcon = icon(<path d="M9 5v14M15 5v14" strokeWidth="3" />);
export const PinIcon = icon(<><path d="M12 21s7-6.3 7-11.5a7 7 0 0 0-14 0C5 14.7 12 21 12 21Z" /><circle cx="12" cy="9.5" r="2.4" /></>);
export const CloseIcon = icon(<path d="m6 6 12 12M18 6 6 18" />);
export const TrashIcon = icon(<path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13" />);
export const EyeIcon = icon(<><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="2.8" /></>);
export const ZoomOutIcon = icon(<path d="M9 3H3v6M15 3h6v6M9 21H3v-6M15 21h6v-6" />);

/** Points right; rotate for the other directions. */
export function ArrowIcon({ direction, size = 26 }: { direction: 'straight' | 'right' | 'left' | 'back' | 'here'; size?: number }) {
  const turn = { right: 0, back: 90, left: 180, straight: -90, here: -90 }[direction];
  if (direction === 'here') return <PinIcon size={size} />;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ transform: `rotate(${turn}deg)` }}>
      <path d="M4 12h15M13 6l6 6-6 6" />
    </svg>
  );
}
