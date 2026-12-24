type P = { size?: number };
const svg = (size: number, children: React.ReactNode) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const Shield = ({ size = 18 }: P) => svg(size, <><path d="M12 2 4 5v6c0 5.2 3.4 9.7 8 11 4.6-1.3 8-5.8 8-11V5z" /><circle cx="12" cy="11" r="2" /><path d="M12 13v3" /></>);
export const ShieldCheck = ({ size = 18 }: P) => svg(size, <><path d="M12 2 4 5v6c0 5.2 3.4 9.7 8 11 4.6-1.3 8-5.8 8-11V5z" /><path d="m9 12 2 2 4-4" /></>);
export const Lock = ({ size = 14 }: P) => svg(size, <><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>);
export const Paperclip = ({ size = 20 }: P) => svg(size, <path d="m21 11-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6L15 6.6" />);
export const Send = ({ size = 20 }: P) => svg(size, <><path d="m22 2-7 20-4-9-9-4z" /><path d="M22 2 11 13" /></>);
export const Plus = ({ size = 18 }: P) => svg(size, <><path d="M12 5v14" /><path d="M5 12h14" /></>);
export const QR = ({ size = 18 }: P) => svg(size, <><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3" /></>);
export const Server = ({ size = 18 }: P) => svg(size, <><rect x="3" y="4" width="18" height="7" rx="1" /><rect x="3" y="13" width="18" height="7" rx="1" /><path d="M7 8h.01M7 17h.01" /></>);
export const Timer = ({ size = 18 }: P) => svg(size, <><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2 2M9 2h6" /></>);
export const Check = ({ size = 14 }: P) => svg(size, <path d="m5 12 5 5L20 7" />);
export const CheckCheck = ({ size = 14 }: P) => svg(size, <><path d="m2 12 5 5L17 7" /><path d="m12 17 10-10" /></>);
export const Clock = ({ size = 14 }: P) => svg(size, <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>);
export const Alert = ({ size = 14 }: P) => svg(size, <><circle cx="12" cy="12" r="9" /><path d="M12 8v4M12 16h.01" /></>);
export const File = ({ size = 22 }: P) => svg(size, <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></>);
export const Back = ({ size = 20 }: P) => svg(size, <path d="m15 18-6-6 6-6" />);
export const More = ({ size = 18 }: P) => svg(size, <><circle cx="12" cy="5" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="12" cy="19" r="1" /></>);
export const Dots = ({ size = 20 }: P) => svg(size, <><circle cx="5" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="19" cy="12" r="1.2" /></>);
export const Reply = ({ size = 22 }: P) => svg(size, <path d="m9 7-5 5 5 5M4 12h10a6 6 0 0 1 6 6" />);
export const Mic = ({ size = 26 }: P) => svg(size, <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M6 11a6 6 0 0 0 12 0M12 17v4" /></>);
export const Play = ({ size = 24 }: P) => svg(size, <path d="M8 5v14l11-7z" fill="currentColor" />);
export const Pause = ({ size = 24 }: P) => svg(size, <path d="M8 5v14M16 5v14" strokeWidth="4" />);
export const SearchIcon = ({ size = 24 }: P) => svg(size, <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>);
export const Close = ({ size = 22 }: P) => svg(size, <path d="M6 6l12 12M18 6 6 18" />);
export const Gear = ({ size = 22 }: P) => svg(size, <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>);
export const Copy = ({ size = 22 }: P) => svg(size, <><rect x="9" y="9" width="11" height="11" /><path d="M5 15V4h11" /></>);
export const Trash = ({ size = 22 }: P) => svg(size, <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />);
export const Download = ({ size = 22 }: P) => svg(size, <path d="M12 4v11M7 11l5 5 5-5M5 20h14" />);
export const Pencil = ({ size = 22 }: P) => svg(size, <path d="M4 20h4L20 8l-4-4L4 16z" />);
export const Block = ({ size = 22 }: P) => svg(size, <><circle cx="12" cy="12" r="9" /><path d="m6 6 12 12" /></>);
export const LinkIcon = ({ size = 22 }: P) => svg(size, <path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1" />);
export const Shutter = ({ size = 30 }: P) =>
  svg(
    size,
    <>
      <circle cx="12" cy="12" r="9.500" />
      <path d="M21.500 12 11.300 16.100M16.800 20.200 8.100 13.500M7.300 20.200 8.800 9.300M2.500 12l10.200-4.100M7.300 3.800l8.600 6.700M16.800 3.800l-1.600 10.900" />
    </>,
  );
