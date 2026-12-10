import React from 'react';
import {Download, Search, X} from 'lucide-react';
import {motion} from 'motion/react';
import {MainTab, MobileTab} from '../types';
import {CemifyMark, IconBrowseGrid} from './CemifyIcons';

interface FloatingTopIslandsProps {
  activeTab: MainTab;
  onSelectTab: (tab: MainTab) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSearchFocusOrSubmit: () => void;
  downloadsCount: number;
}

export const FloatingTopIslands: React.FC<FloatingTopIslandsProps> = ({
  activeTab,
  onSelectTab,
  searchQuery,
  onSearchChange,
  onSearchFocusOrSubmit,
  downloadsCount,
}) => {
  return (
    <header className="sticky top-0 z-30 pt-3 pb-2 px-4 sm:px-6 pointer-events-none">
      <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
        {/* Island 1: Brand */}
        <button
          type="button"
          onClick={() => {
            onSearchChange('');
            onSelectTab('browse');
          }}
          className="pointer-events-auto flex items-center gap-2.5 px-3.5 py-2 rounded-2xl bg-[#16161C]/88 backdrop-blur-2xl border border-white/[0.1] shadow-lg hover:border-white/[0.18] transition-colors shrink-0"
        >
          <CemifyMark className="w-7 h-7 shrink-0" />
          <span className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap">
            Cemify
          </span>
        </button>

        {/* Island 2: Accessible Search (Desktop/Tablet) */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSearchFocusOrSubmit();
          }}
          className="hidden md:flex pointer-events-auto flex-1 max-w-lg items-center relative rounded-2xl bg-[#16161C]/88 backdrop-blur-2xl border border-white/[0.1] shadow-lg focus-within:border-[#FA233B]/70 transition-colors"
        >
          <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => {
              onSearchChange(e.target.value);
              if (activeTab !== 'browse') {
                onSelectTab('browse');
              }
            }}
            placeholder="Search songs, artists, albums..."
            aria-label="Search songs, artists, albums"
            className="w-full bg-transparent pl-10 pr-9 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute right-2.5 p-1 text-zinc-400 hover:text-white rounded-md"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </form>

        {/* Island 3: Desktop Browse + Download music ONLY */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex pointer-events-auto items-center gap-1 p-1.5 rounded-2xl bg-[#16161C]/88 backdrop-blur-2xl border border-white/[0.1] shadow-lg shrink-0"
        >
          <button
            type="button"
            onClick={() => onSelectTab('browse')}
            className={`relative flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'browse' ? 'text-white' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {activeTab === 'browse' && (
              <motion.span
                layoutId="cemify-desktop-island"
                transition={{type: 'spring', stiffness: 450, damping: 34}}
                className="absolute inset-0 rounded-xl bg-white/[0.12] border border-white/[0.08]"
              />
            )}
            <IconBrowseGrid
              className={`w-4 h-4 relative z-10 ${
                activeTab === 'browse' ? 'text-[#FA233B]' : ''
              }`}
            />
            <span className="relative z-10">Browse</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('downloads')}
            className={`relative flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'downloads' ? 'text-white' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {activeTab === 'downloads' && (
              <motion.span
                layoutId="cemify-desktop-island"
                transition={{type: 'spring', stiffness: 450, damping: 34}}
                className="absolute inset-0 rounded-xl bg-white/[0.12] border border-white/[0.08]"
              />
            )}
            <Download
              className={`w-4 h-4 relative z-10 ${
                activeTab === 'downloads' ? 'text-[#FA233B]' : ''
              }`}
            />
            <span className="relative z-10">Download music</span>
            {downloadsCount > 0 && (
              <span className="relative z-10 font-mono text-[11px] tabular-nums text-zinc-300">
                {downloadsCount}
              </span>
            )}
          </button>
        </nav>
      </div>
    </header>
  );
};

interface MobileBottomNavProps {
  activeMobileTab: MobileTab;
  onSelectMobileTab: (tab: MobileTab) => void;
  downloadsCount: number;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeMobileTab,
  onSelectMobileTab,
  downloadsCount,
}) => {
  const items: Array<{id: MobileTab; label: string; icon: React.ReactNode; count?: number}> = [
    {id: 'browse', label: 'Browse', icon: <IconBrowseGrid className="w-4 h-4" />},
    {id: 'search', label: 'Search', icon: <Search className="w-4 h-4" />},
    {
      id: 'downloads',
      label: 'Download music',
      icon: <Download className="w-4 h-4" />,
      count: downloadsCount > 0 ? downloadsCount : undefined,
    },
  ];

  return (
    <nav
      aria-label="Mobile navigation"
      className="md:hidden shrink-0 h-13 bg-[#121218]/95 backdrop-blur-2xl border-t border-white/[0.08] grid grid-cols-3"
    >
      {items.map((item) => {
        const active = activeMobileTab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectMobileTab(item.id)}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors whitespace-nowrap px-1 ${
              active ? 'text-[#FA233B]' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <div className="relative flex items-center justify-center">
              {item.icon}
              {item.count !== undefined && (
                <span className="ml-1 font-mono text-[10px] tabular-nums text-zinc-300">
                  {item.count}
                </span>
              )}
            </div>
            <span className="truncate max-w-full">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
};
