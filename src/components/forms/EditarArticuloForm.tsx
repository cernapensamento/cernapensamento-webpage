"use client";

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import ArticleEditor, {
  ArticleData,
  EditorAction,
} from '@/components/escritorio/ArticleEditor';
import type { LocalizedString, PublicationDetail } from '@/lib/db/types';
import { useToast } from '@/components/ui/FeedbackProvider';
import {
  saveArticleAction,
  type SaveArticleInput,
  type SaveArticleResult,
} from '@/actions/articles';
import { isDraftAction, type PermissionValue } from '@/lib/db/schema';
import { getDictionaryClient, type Dictionary } from '@/dictionaries/client';
import { i18n, type Locale } from '@/i18n-config';
import { getPublicationLanguageMode } from '@/lib/i18n/publicationLanguage';
import { useLocale } from '@/hooks/useLocale';

type ArticleEditorDict = Partial<Dictionary['articleEditor']>;

export interface BuildEditorSaveInputOptions {
  id?: string;
  action: EditorAction;
  lang?: Locale | string;
}

function collectLocalizedField(
  data: ArticleData,
  field: 'title' | 'subtitle' | 'content' | 'cover_image_caption',
  legacyPrefix?: 'titulo' | 'subtitulo' | 'contenido'
): Record<string, string> {
  const dataRecord = data as Record<string, unknown>;
  const fieldMap = data[field] as LocalizedString | null | undefined;
  const locales = new Set<string>(i18n.locales);

  if (fieldMap && typeof fieldMap === 'object') {
    for (const key of Object.keys(fieldMap)) {
      locales.add(key);
    }
  }

  if (legacyPrefix) {
    const prefixWithUnderscore = `${legacyPrefix}_`;
    for (const key of Object.keys(dataRecord)) {
      if (key.startsWith(prefixWithUnderscore)) {
        const loc = key.slice(prefixWithUnderscore.length);
        if (loc) locales.add(loc);
      }
    }
  }

  const result: Record<string, string> = {};
  for (const loc of locales) {
    const primaryVal = fieldMap?.[loc];
    const legacyVal = legacyPrefix ? dataRecord[`${legacyPrefix}_${loc}`] : undefined;
    result[loc] =
      (typeof primaryVal === 'string' && primaryVal ? primaryVal : '') ||
      (typeof legacyVal === 'string' && legacyVal ? legacyVal : '') ||
      '';
  }

  return result;
}

/**
 * Builds a locale-agnostic `SaveArticleInput` payload from editor form state,
 * collecting all configured locales plus any extra keys and legacy aliases.
 */
export function buildEditorSaveInput(
  data: ArticleData,
  options: BuildEditorSaveInputOptions
): SaveArticleInput {
  const title = collectLocalizedField(data, 'title', 'titulo');
  const subtitleMap = collectLocalizedField(data, 'subtitle', 'subtitulo');
  const hasSubtitle = Object.values(subtitleMap).some(Boolean);
  const content = collectLocalizedField(data, 'content', 'contenido');
  const coverImageUrl = data.cover_image_url || data.imagen_url || null;
  const coverCaptionMap = collectLocalizedField(data, 'cover_image_caption');
  const hasCoverCaption = Boolean(coverImageUrl) && Object.values(coverCaptionMap).some(Boolean);

  return {
    ...(options.id ? { id: options.id } : {}),
    title,
    subtitle: hasSubtitle ? subtitleMap : null,
    content,
    cover_image_url: coverImageUrl,
    cover_image_caption: hasCoverCaption ? coverCaptionMap : null,
    tags: data.tags || data.tematicas || [],
    type: data.type || data.tipo,
    original_language: data.original_language || data.idioma_original || i18n.defaultLocale,
    ...(data.language_mode ? { language_mode: data.language_mode } : {}),
    show_index: Boolean(data.show_index),
    action: options.action,
    lang: options.lang || i18n.defaultLocale,
  };
}

interface Props {
  mode?: 'create' | 'edit';
  publication?: PublicationDetail;
  /** Backwards compatibility alias for publication */
  articulo?: PublicationDetail;
  permissions?: readonly PermissionValue[];
  lang?: string;
  dict?: ArticleEditorDict;
  /** Destination route after a successful save (defaults to `/${lang}/escritorio`). */
  redirectTo?: string;
  /** Optional save Server Action override (defaults to `saveArticleAction`). */
  saveAction?: (input: SaveArticleInput) => Promise<SaveArticleResult>;
}

export default function EditarArticuloForm({
  mode = 'edit',
  publication,
  articulo,
  permissions,
  lang: propLang,
  dict: propDict,
  redirectTo,
  saveAction = saveArticleAction,
}: Props) {
  const pub = publication || articulo;
  if (mode === 'edit' && !pub) {
    throw new Error('EditarArticuloForm requires a publication prop');
  }

  const detectedLang = useLocale();
  const routeLang = propLang || detectedLang;
  const fallbackDict = getDictionaryClient(routeLang).articleEditor;
  const dict = propDict ? { ...fallbackDict, ...propDict } : fallbackDict;
  const [isPublishing, setIsPublishing] = useState(false);
  const [publicationId, setPublicationId] = useState<string | undefined>(pub?.id);
  const router = useRouter();
  const toast = useToast();
  const isCreate = mode === 'create';

  const initialData: ArticleData | undefined = pub
    ? {
        id: pub.id,
        title: pub.title,
        subtitle: pub.subtitle,
        content: pub.content,
        cover_image_url: pub.cover_image_url,
        cover_image_caption: pub.cover_image_caption ?? null,
        tags: pub.tags?.map((t) => t.slug) || [],
        status: pub.status,
        type: pub.type,
        original_language: pub.original_language,
        language_mode: getPublicationLanguageMode(pub),
        show_index: pub.show_index ?? false,
        published_at: pub.published_at,
      }
    : undefined;

  const handleSave = async (data: ArticleData, action: EditorAction): Promise<boolean> => {
    setIsPublishing(true);
    try {
      const resolvedId = publicationId || data.id;
      const result = await saveAction(
        buildEditorSaveInput(data, {
          ...(resolvedId ? { id: resolvedId } : {}),
          action,
          lang: routeLang,
        })
      );

      if (!result.success) {
        toast.error(result.error || (isCreate ? dict.publishError : dict.saveError));
        return false;
      }

      const successMessage = isDraftAction(action)
        ? isCreate
          ? dict.draftSaved
          : dict.draftUpdated
        : isCreate
          ? dict.actionSuccessGeneric
          : dict.actionSuccess;

      toast.success(successMessage);

      router.push(redirectTo || `/${routeLang}/escritorio`);
      return true;
    } catch (error: unknown) {
      console.error('[EditarArticuloForm] Unexpected error on save:', error);
      toast.error(isCreate ? dict.unexpectedPublishError : dict.unexpectedError);
      return false;
    } finally {
      setIsPublishing(false);
    }
  };

  return (
    <ArticleEditor
      mode={mode}
      initialData={initialData}
      onSave={handleSave}
      onDraftCreated={({ id }) => setPublicationId(id)}
      isPublishing={isPublishing}
      permissions={permissions}
    />
  );
}
