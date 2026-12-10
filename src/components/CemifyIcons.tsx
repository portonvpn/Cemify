import React from 'react';

interface IconProps {
  className?: string;
}

export const CemifyMark: React.FC<IconProps> = ({className = 'w-8 h-8'}) => (
  <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <rect width="64" height="64" rx="16" fill="#FA233B" />
    <circle
      cx="32"
      cy="32"
      r="18"
      stroke="#FFFFFF"
      strokeWidth="3.5"
      strokeDasharray="78 24"
      strokeLinecap="round"
    />
    <circle
      cx="32"
      cy="32"
      r="10.5"
      stroke="#FFFFFF"
      strokeWidth="3.5"
      strokeDasharray="44 18"
      strokeLinecap="round"
    />
    <circle cx="32" cy="32" r="4" fill="#FFFFFF" />
  </svg>
);

export const IconListenNow: React.FC<IconProps> = ({className = 'w-4 h-4'}) => (
  <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <circle cx="10" cy="10" r="7.5" stroke="currentColor" strokeWidth="1.6" />
    <path d="M8.2 7.2L13 10L8.2 12.8V7.2Z" fill="currentColor" />
  </svg>
);

export const IconBrowseGrid: React.FC<IconProps> = ({className = 'w-4 h-4'}) => (
  <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <rect x="2.75" y="2.75" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
    <rect x="11.25" y="2.75" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
    <rect x="2.75" y="11.25" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
    <rect x="11.25" y="11.25" width="6" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
  </svg>
);

export const IconPlaylistStack: React.FC<IconProps> = ({className = 'w-4 h-4'}) => (
  <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <path d="M3.5 5.5H16.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    <path d="M3.5 9.5H12.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    <path d="M3.5 13.5H10.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    <circle cx="14.5" cy="14" r="2.2" stroke="currentColor" strokeWidth="1.6" />
    <path d="M16.7 14V8.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

export const IconLinkDownload: React.FC<IconProps> = ({className = 'w-4 h-4'}) => (
  <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <path
      d="M8.5 11.5L11.5 8.5M7.2 13.8L5.8 15.2C4.6 16.4 2.7 16.4 1.5 15.2C0.3 14 0.3 12.1 1.5 10.9L3.9 8.5C5.1 7.3 7 7.3 8.2 8.5"
      transform="translate(2.5 1.5) scale(0.85)"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
    />
    <path
      d="M10 10.5V16.5M10 16.5L7.5 14M10 16.5L12.5 14"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const IconActionsPipeline: React.FC<IconProps> = ({className = 'w-4 h-4'}) => (
  <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <circle cx="5" cy="5.5" r="2" stroke="currentColor" strokeWidth="1.6" />
    <circle cx="15" cy="5.5" r="2" stroke="currentColor" strokeWidth="1.6" />
    <circle cx="10" cy="14.5" r="2" stroke="currentColor" strokeWidth="1.6" />
    <path d="M6.7 6.8L8.8 12.7M13.3 6.8L11.2 12.7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

export const IconArchiveZip: React.FC<IconProps> = ({className = 'w-4 h-4'}) => (
  <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
    <rect x="3.5" y="3" width="13" height="14" rx="2" stroke="currentColor" strokeWidth="1.6" />
    <path d="M10 3V11M8.5 5.5H11.5M8.5 8H11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    <rect x="8.2" y="11" width="3.6" height="3" rx="0.8" stroke="currentColor" strokeWidth="1.4" />
  </svg>
);
