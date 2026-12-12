'use client';

import React from 'react';
import { getDictionaryClient } from '@/dictionaries/client';
import type { Locale } from '@/i18n-config';
import { useAdminSearchParam } from './useAdminSearchParam';

export interface AdminSearchBarProps {
  lang: Locale;
  placeholder?: string;
  paramKey?: string;
  debounceMs?: number;
  className?: string;
}

export default function AdminSearchBar({
  lang,
  placeholder,
  paramKey,
  debounceMs,
  className = '',
}: AdminSearchBarProps) {
  const dict = getDictionaryClient(lang);
  const { value, onChange, onSubmitNow } = useAdminSearchParam({ paramKey, debounceMs });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmitNow();
  };

  return (
    <form onSubmit={handleSubmit} className={`relative flex-1 max-w-md ${className}`}>
      <span
        className="material-symbols-outlined text-[16px] text-charcoal/40 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
        aria-hidden="true"
      >
        search
      </span>
      <input
        type="text"
        role="searchbox"
        aria-label={placeholder ?? dict.admin.search.placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder ?? dict.admin.search.placeholder}
        className="w-full pl-9 pr-8 py-2 text-sm font-sans bg-surface border border-lines text-charcoal placeholder:text-charcoal/40 focus:border-gold focus:outline-none"
      />
      {value.length > 0 && (
        <button
          type="button"
          onClick={() => onSubmitNow('')}
          aria-label={dict.admin.search.clearAria}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-charcoal/50 hover:text-charcoal cursor-pointer"
        >
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
            close
          </span>
        </button>
      )}
    </form>
  );
}
