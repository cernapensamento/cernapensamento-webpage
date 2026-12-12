import Link from 'next/link';
import { getDictionaryClient } from '@/dictionaries/client';
import type { Locale } from '@/i18n-config';

export interface AdminAccessDeniedProps {
  lang: Locale;
  backHref?: string;
}

/**
 * In-shell 403 / access-denied panel rendered when a user holding `admin:access`
 * visits an unpermitted section URL directly.
 */
export default function AdminAccessDenied({ lang, backHref }: AdminAccessDeniedProps) {
  const dict = getDictionaryClient(lang);
  const targetHref = backHref ?? `/${lang}/admin`;

  return (
    <section
      role="alert"
      className="border border-lines bg-surface p-8 md:p-10 max-w-2xl space-y-4"
    >
      <p className="text-[11px] font-sans font-bold uppercase tracking-[0.2em] text-gold">
        {dict.admin.accessDenied.eyebrow}
      </p>
      <h2 className="font-serif text-2xl md:text-3xl font-bold text-charcoal">
        {dict.admin.accessDenied.title}
      </h2>
      <p className="font-sans text-sm text-charcoal/70 leading-relaxed">
        {dict.admin.accessDenied.description}
      </p>
      <div className="pt-2">
        <Link
          href={targetHref}
          className="inline-flex items-center gap-2 px-4 py-2.5 border border-charcoal bg-charcoal text-parchment hover:bg-gold hover:border-gold hover:text-charcoal transition-colors text-xs font-sans font-bold uppercase tracking-[0.16em]"
        >
          <span>{dict.admin.accessDenied.backToAdmin}</span>
        </Link>
      </div>
    </section>
  );
}
