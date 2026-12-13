import React from 'react';
import { getDictionaryClient } from '@/dictionaries/client';
import type { Locale } from '@/i18n-config';
import type { AdminSectionId } from '@/lib/admin/navigation';
import AdminSubNav from './AdminSubNav';

export interface AdminShellProps {
  lang: Locale;
  permittedSections: readonly AdminSectionId[];
  children: React.ReactNode;
}

/**
 * Variant B ("Journal Top-Bar Console") Admin Panel shell.
 * Renders inside PublicNavBar and SiteFooter with an editorial serif header band,
 * sticky horizontal sub-navigation tab bar, and centered max-w-[1280px] container.
 */
export default function AdminShell({ lang, permittedSections, children }: AdminShellProps) {
  const dict = getDictionaryClient(lang);

  return (
    <div className="w-full flex-1 bg-parchment text-charcoal pb-20">
      <div className="border-b border-lines bg-surface/60 sticky top-16 md:top-20 z-30 backdrop-blur-xs">
        <div className="max-w-[1280px] mx-auto px-5 md:px-10 pt-6 pb-0">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4">
            <div>
              <p className="text-[11px] font-sans font-bold uppercase tracking-[0.22em] text-gold">
                {dict.admin.eyebrow}
              </p>
              <h1 className="font-serif text-3xl md:text-4xl font-bold mt-1 text-charcoal">
                {dict.admin.title}
              </h1>
            </div>
          </div>

          <AdminSubNav lang={lang} permittedSections={permittedSections} />
        </div>
      </div>

      <div className="max-w-[1280px] mx-auto px-5 md:px-10 py-8">
        {children}
      </div>
    </div>
  );
}
