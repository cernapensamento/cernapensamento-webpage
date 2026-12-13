'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { getDictionaryClient } from '@/dictionaries/client';
import type { Locale } from '@/i18n-config';
import {
  ADMIN_SECTION_CONFIGS,
  buildAdminSectionPath,
  type AdminSectionId,
} from '@/lib/admin/navigation';

export interface AdminSubNavProps {
  lang: Locale;
  permittedSections: readonly AdminSectionId[];
}

export default function AdminSubNav({ lang, permittedSections }: AdminSubNavProps) {
  const pathname = usePathname();
  const dict = getDictionaryClient(lang);
  const permittedSet = new Set(permittedSections);
  const visibleConfigs = ADMIN_SECTION_CONFIGS.filter((cfg) => permittedSet.has(cfg.id));

  if (visibleConfigs.length === 0) {
    return null;
  }

  return (
    <nav
      aria-label={dict.admin.subNavAria}
      className="flex items-center gap-1 overflow-x-auto scrollbar-none -mb-px"
    >
      {visibleConfigs.map((cfg) => {
        const href = buildAdminSectionPath(lang, cfg.id);
        const isActive = pathname === href || pathname?.startsWith(`${href}/`);
        return (
          <Link
            key={cfg.id}
            href={href}
            aria-current={isActive ? 'page' : undefined}
            className={`px-4 py-3 text-xs font-sans font-bold uppercase tracking-[0.14em] whitespace-nowrap border-b-2 transition-colors ${
              isActive
                ? 'border-gold text-charcoal bg-parchment'
                : 'border-transparent text-charcoal/60 hover:text-charcoal'
            }`}
          >
            {dict.admin.sections[cfg.id]}
          </Link>
        );
      })}
    </nav>
  );
}
