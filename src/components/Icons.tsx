import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

const baseProps: IconProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
};

/** Sculpted Reel V2 mark matching PWA icon.svg on Studio Obsidian Dark. */
export function BrandMark({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[24%] border border-white/[0.14] bg-[#0B0D12] shadow-[0_2px_8px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.08)] ${className}`}
    >
      <svg viewBox="0 0 256 256" className="h-full w-full" fill="none">
        <g transform="translate(38.4, 38.4) scale(0.70)">
          <path
            fill="#F8FAFC"
            d="M34 56 A32 32 0 0 1 66 24 H196 C214 24 225 36 218 52 C192 110 132 152 60 158 C44 159 34 148 34 134 V56 Z"
          />
          <path
            fill="#E11D48"
            d="M112 232 H190 A32 32 0 0 0 222 200 V122 C222 106 203 98 192 109 L101 200 C90 211 98 232 112 232 Z"
          />
        </g>
      </svg>
    </span>
  );
}

export function ArrowLeftIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M15 6l-6 6 6 6" />
    </svg>
  );
}

export function ChevronRightIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

export function PlusIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} strokeWidth={2.1} className={className} {...props}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function ShieldNoticeIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M12 3l7 3v5.5c0 4.4-2.9 8.1-7 9.5-4.1-1.4-7-5.1-7-9.5V6l7-3Z" />
      <path d="M12 8.5v4" />
      <circle cx="12" cy="15.5" r="0.6" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function LockIcon({ className = 'h-3.5 w-3.5', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V7.5a4 4 0 0 1 8 0V11" />
    </svg>
  );
}

export function MicIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6" />
    </svg>
  );
}

export function StopSquareIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function PlayIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M7.5 5.8c0-.78.86-1.25 1.52-.83l9.2 5.8a.98.98 0 0 1 0 1.66l-9.2 5.8c-.66.42-1.52-.05-1.52-.83V5.8Z" />
    </svg>
  );
}

export function PauseIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <rect x="6" y="5" width="4" height="14" rx="1.2" />
      <rect x="14" y="5" width="4" height="14" rx="1.2" />
    </svg>
  );
}

export function RefreshIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M20 12a8 8 0 1 1-2.34-5.66" />
      <path d="M20 4v5h-5" />
    </svg>
  );
}

export function CopyIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
    </svg>
  );
}

export function CheckIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} strokeWidth={2.1} className={className} {...props}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

export function DocumentTextIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
      <path d="M14 3v5h5M8.5 13h7M8.5 16.5h4.5" />
    </svg>
  );
}

export function VideoCameraIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <rect x="3" y="6.5" width="13" height="11" rx="2.5" />
      <path d="M16 10.5l5-3v9l-5-3v-3Z" />
    </svg>
  );
}

export function FilmIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M7 4v16M17 4v16M3 12h18M3 8h4M3 16h4M17 8h4M17 16h4" />
    </svg>
  );
}

export function ShareIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M12 3v11M8 7l4-4 4 4" />
      <path d="M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />
    </svg>
  );
}

export function DownloadIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M12 4v11M8 11l4 4 4-4" />
      <path d="M5 19h14" />
    </svg>
  );
}

export function BookmarkIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M6 4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21l-6-3.8L6 21V4.5Z" />
    </svg>
  );
}

export function SubtitlesIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M7 13h4M13 13h4M7 16h7" />
    </svg>
  );
}

export function CalendarIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <rect x="3" y="5" width="18" height="16" rx="2.5" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  );
}

export function BellIcon({ className = 'h-4 w-4', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M6 9.5a6 6 0 1 1 12 0c0 4 1.5 5.5 2 6.5H4c.5-1 2-2.5 2-6.5Z" />
      <path d="M9.5 19a2.5 2.5 0 0 0 5 0" />
    </svg>
  );
}

export function MusicNoteIcon({ className = 'h-3.5 w-3.5', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M9 17.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm10-2a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z" />
      <path d="M9 17.5V6l10-2v11.5" />
    </svg>
  );
}

export function ShoppingBagIcon({ className = 'h-3.5 w-3.5', ...props }: IconProps) {
  return (
    <svg {...baseProps} className={className} {...props}>
      <path d="M6 8h12l-1 12H7L6 8Z" />
      <path d="M9 8V6a3 3 0 0 1 6 0v2" />
    </svg>
  );
}
