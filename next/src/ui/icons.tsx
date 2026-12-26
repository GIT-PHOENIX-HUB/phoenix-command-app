import type { ReactNode } from 'react';

function Svg({ children, size = 28 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}
type P = { size?: number };
export const IconMic = (p: P) => (<Svg {...p}><rect x="9" y="2.5" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3.5" /></Svg>);
export const IconCamera = (p: P) => (<Svg {...p}><path d="M3 8h3.5L8 5.5h8L17.5 8H21v11H3z" /><circle cx="12" cy="13" r="3.5" /></Svg>);
export const IconHand = (p: P) => (<Svg {...p}><path d="M12 3v9M12 16.5v.5" /><circle cx="12" cy="12" r="9.5" /></Svg>);
export const IconSend = (p: P) => (<Svg {...p}><path d="M3 11.5 21 3l-6 18-3.5-7.5z" /></Svg>);
export const IconSpeaker = (p: P) => (<Svg {...p}><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9a4.5 4.5 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" /></Svg>);
export const IconStop = (p: P) => (<Svg {...p}><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" /></Svg>);
export const IconPlay = (p: P) => (<Svg {...p}><path d="M7 4.5v15l12-7.5z" fill="currentColor" /></Svg>);
export const IconBack = (p: P) => (<Svg {...p}><path d="M15 5l-7 7 7 7" /></Svg>);
export const IconCheck = (p: P) => (<Svg {...p}><path d="M4.5 12.5l5 5L19.5 7" /></Svg>);
export const IconPhone = (p: P) => (<Svg {...p}><rect x="6.5" y="2.5" width="11" height="19" rx="2.5" /><path d="M11 18h2" /></Svg>);
export const IconClock = (p: P) => (<Svg {...p}><circle cx="12" cy="12" r="9.5" /><path d="M12 6.5V12l3.5 2.5" /></Svg>);
export const IconList = (p: P) => (<Svg {...p}><path d="M8 6h12M8 12h12M8 18h12M4 6h.5M4 12h.5M4 18h.5" /></Svg>);
export const IconUser = (p: P) => (<Svg {...p}><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></Svg>);
export const IconInbox = (p: P) => (<Svg {...p}><path d="M3 13l3-8.5h12L21 13v6.5H3zM3 13h5l1.5 3h5L16 13h5" /></Svg>);
export const IconPen = (p: P) => (<Svg {...p}><path d="M4 20l1-4.5L16.5 4l3.5 3.5L8.5 19zM14 6.5l3.5 3.5" /></Svg>);
export const IconSun = (p: P) => (<Svg {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.2 5.2l1.5 1.5M17.3 17.3l1.5 1.5M5.2 18.8l1.5-1.5M17.3 6.7l1.5-1.5" /></Svg>);
export const IconPin = (p: P) => (<Svg {...p}><path d="M12 21.5s7-6.2 7-11.5a7 7 0 0 0-14 0c0 5.300 7 11.500 7 11.500z" /><circle cx="12" cy="10" r="2.5" /></Svg>);
