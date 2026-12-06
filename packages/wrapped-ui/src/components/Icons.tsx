import type { SourceType } from "@workwrapped/schema";

interface IconProps {
  className?: string;
  size?: number | string;
}

function Svg({ children, className, size = "1em" }: IconProps & { children: React.ReactNode }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

export const IconPause = (p: IconProps) => (
  <Svg {...p}>
    <path d="M8 5v14M16 5v14" strokeWidth={3} />
  </Svg>
);
export const IconPlay = (p: IconProps) => (
  <Svg {...p}>
    <path d="M7 4.5v15l12.5-7.5z" fill="currentColor" strokeWidth={1.5} />
  </Svg>
);
export const IconReplay = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 12a8 8 0 1 0 2.4-5.7" />
    <path d="M4 4v4.5h4.5" />
  </Svg>
);
export const IconClose = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 6l12 12M18 6L6 18" strokeWidth={2.5} />
  </Svg>
);
export const IconExpand = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
  </Svg>
);
export const IconShrink = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
  </Svg>
);
export const IconChevronLeft = (p: IconProps) => (
  <Svg {...p}>
    <path d="M15 5l-7 7 7 7" strokeWidth={2.5} />
  </Svg>
);
export const IconChevronRight = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 5l7 7-7 7" strokeWidth={2.5} />
  </Svg>
);
export const IconEvidence = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 3h8l4 4v6" />
    <path d="M6 3v18h6" />
    <circle cx="16.5" cy="16.5" r="3" />
    <path d="M18.8 18.8L21 21" />
  </Svg>
);
export const IconCount = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v6M12 7.5v.01" strokeWidth={2.5} />
  </Svg>
);
export const IconCheck = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 12.5l4.5 4.5L19 7.5" strokeWidth={3} />
  </Svg>
);
export const IconExport = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 15V3M7 8l5-5 5 5" />
    <path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
  </Svg>
);
export const IconSwap = (p: IconProps) => (
  <Svg {...p}>
    <path d="M7 7h12l-3-3M17 17H5l3 3" />
  </Svg>
);

export function SourceGlyph({ source, ...p }: IconProps & { source: SourceType }) {
  switch (source) {
    case "mail-sent":
      return (
        <Svg {...p}>
          <path d="M3 6h18v12H3z" />
          <path d="M3 6l9 7 9-7" />
        </Svg>
      );
    case "mail-received":
      return (
        <Svg {...p}>
          <path d="M3 9v10h18V9" />
          <path d="M3 9l9 6 9-6M12 3v6M9 6l3 3 3-3" />
        </Svg>
      );
    case "calendar":
      return (
        <Svg {...p}>
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M3 10h18M8 3v4M16 3v4" />
        </Svg>
      );
    case "teams-chat":
      return (
        <Svg {...p}>
          <path d="M4 5h16v11H9l-5 4z" />
        </Svg>
      );
    case "teams-channel":
      return (
        <Svg {...p}>
          <path d="M9 4L7 20M17 4l-2 16M4 9h16M3 15h16" />
        </Svg>
      );
    case "files":
      return (
        <Svg {...p}>
          <path d="M6 3h8l5 5v13H6z" />
          <path d="M14 3v5h5" />
        </Svg>
      );
    case "planner":
    case "todo":
      return (
        <Svg {...p}>
          <rect x="3.5" y="3.5" width="17" height="17" rx="3" />
          <path d="M8 12.5l3 3 5.5-6" />
        </Svg>
      );
    case "transcript":
      return (
        <Svg {...p}>
          <path d="M4 6h16M4 11h12M4 16h16M4 21h8" />
        </Svg>
      );
    default:
      return (
        <Svg {...p}>
          <circle cx="12" cy="12" r="8" />
        </Svg>
      );
  }
}
