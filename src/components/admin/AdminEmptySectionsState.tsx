import Link from 'next/link';
import { getDictionaryClient } from '@/dictionaries/client';
import type { Locale } from '@/i18n-config';

export interface AdminEmptySectionsStateProps {
  lang: Locale;
}

/**
 * Bilingual in-shell fallback rendered at `/[lang]/admin` when a user holds
 * `admin:access` with zero matching section-entry permissions.
 */
export default function AdminEmptySectionsState({ lang }: AdminEmptySectionsStateProps) {
  const dict = getDictionaryClient(lang);

  return (
    <section className="border border-lines bg-surface p-8 md:p-10 max-w-2xl space-y-4">
      <p className="text-[11px] font-sans font-bold uppercase tracking-[0.2em] text-gold">
        {dict.admin.emptySections.eyebrow}
      </p>
      <h2 className="font-serif text-2xl md:text-3xl font-bold text-charcoal">
        {dict.admin.emptySections.title}
      </h2>
      <p className="font-sans text-sm text-charcoal/70 leading-relaxed">
        {dict.admin.emptySections.description}
      </p>
      <div className="pt-2">
        <Link
          href={`/${lang}/escritorio/perfil`}
          className="inline-flex items-center gap-2 px-4 py-2.5 border border-lines hover:border-gold bg-parchment text-charcoal hover:text-gold transition-colors text-xs font-sans font-bold uppercase tracking-[0.16em]"
        >
          <span>{dict.admin.emptySections.backToProfile}</span>
        </Link>
      </div>
    </section>
  );
}
