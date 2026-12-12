'use client';

import React, { useId, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import type { AdminTagRow } from '@/lib/db';
import type { Locale } from '@/i18n-config';
import { getDictionaryClient } from '@/dictionaries/client';
import { buildAdminPageHref } from '@/lib/admin/searchParams';
import { slugify } from '@/lib/utils/slug';
import { useToast } from '@/components/ui/FeedbackProvider';
import {
  createAdminTagAction,
  updateAdminTagAction,
  deleteAdminTagAction,
} from '@/actions/admin/tags';
import AdminSearchBar from './AdminSearchBar';
import AdminConfirmModal from './AdminConfirmModal';

export interface AdminTagsTableProps {
  lang: Locale;
  tags: readonly AdminTagRow[];
  totalCount: number;
  page: number;
  totalPages: number;
  searchQuery: string;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
}

type EditableField = 'slug' | 'nameGl' | 'nameEs';

interface EditingCellState {
  tagId: string;
  field: EditableField;
  value: string;
}

export default function AdminTagsTable({
  lang,
  tags,
  totalCount,
  page,
  totalPages,
  searchQuery,
  canCreate,
  canUpdate,
  canDelete,
}: AdminTagsTableProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const toast = useToast();
  const createFormId = useId();

  const dict = getDictionaryClient(lang);
  const t = dict.admin.tags;
  const paginationDict = dict.admin.pagination;

  // Creation row state
  const [newSlug, setNewSlug] = useState('');
  const [newNameGl, setNewNameGl] = useState('');
  const [newNameEs, setNewNameEs] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  // Inline cell edit state
  const [editingCell, setEditingCell] = useState<EditingCellState | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<AdminTagRow | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const basePath = `/${lang}/admin/tags`;
  const isOutOfRange = totalCount > 0 && tags.length === 0;

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreate || isCreating) return;

    const trimmedGl = newNameGl.trim();
    const trimmedEs = newNameEs.trim();
    if (!trimmedGl || !trimmedEs) {
      setCreateError(t.errors.bothNamesRequired);
      return;
    }

    const normalizedSlug = slugify(newSlug.trim() ? newSlug.trim() : trimmedGl);
    if (!normalizedSlug) {
      setCreateError(t.errors.invalidSlug);
      return;
    }

    setCreateError(null);
    setIsCreating(true);
    try {
      const result = await createAdminTagAction({
        slug: normalizedSlug,
        nameGl: trimmedGl,
        nameEs: trimmedEs,
        lang,
      });

      if (!result.success) {
        setCreateError(result.error ?? t.errors.createFailed);
        return;
      }

      setNewSlug('');
      setNewNameGl('');
      setNewNameEs('');
      toast.success(t.create.success);
      router.refresh();
    } finally {
      setIsCreating(false);
    }
  };

  const startEditing = (tag: AdminTagRow, field: EditableField) => {
    if (!canUpdate || isSavingEdit) return;
    setEditError(null);
    setEditingCell({
      tagId: tag.id,
      field,
      value: tag[field],
    });
  };

  const cancelEditing = () => {
    if (isSavingEdit) return;
    setEditingCell(null);
    setEditError(null);
  };

  const saveEditing = async (tag: AdminTagRow) => {
    if (!editingCell || editingCell.tagId !== tag.id || isSavingEdit) return;

    const nextSlugRaw = editingCell.field === 'slug' ? editingCell.value : tag.slug;
    const nextNameGl = (editingCell.field === 'nameGl' ? editingCell.value : tag.nameGl).trim();
    const nextNameEs = (editingCell.field === 'nameEs' ? editingCell.value : tag.nameEs).trim();

    if (!nextNameGl || !nextNameEs) {
      setEditError(t.errors.bothNamesRequired);
      return;
    }

    const normalizedSlug = slugify(nextSlugRaw.trim());
    if (!normalizedSlug) {
      setEditError(t.errors.invalidSlug);
      return;
    }

    // No-op check
    if (
      normalizedSlug === tag.slug &&
      nextNameGl === tag.nameGl &&
      nextNameEs === tag.nameEs
    ) {
      setEditingCell(null);
      setEditError(null);
      return;
    }

    setEditError(null);
    setIsSavingEdit(true);
    try {
      const result = await updateAdminTagAction({
        tagId: tag.id,
        slug: normalizedSlug,
        nameGl: nextNameGl,
        nameEs: nextNameEs,
        lang,
      });

      if (!result.success) {
        setEditError(result.error ?? t.errors.updateFailed);
        return;
      }

      setEditingCell(null);
      toast.success(t.edit.success);
      router.refresh();
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || isDeleting) return;
    setDeleteError(null);
    setIsDeleting(true);
    try {
      const result = await deleteAdminTagAction({
        tagId: deleteTarget.id,
        lang,
      });

      if (!result.success) {
        setDeleteError(result.error ?? t.errors.deleteFailed);
        return;
      }

      setDeleteTarget(null);
      toast.success(t.delete.success);
      router.refresh();
    } finally {
      setIsDeleting(false);
    }
  };

  const renderEditableCell = (tag: AdminTagRow, field: EditableField) => {
    const isEditingThis =
      editingCell !== null &&
      editingCell.tagId === tag.id &&
      editingCell.field === field;

    const ariaLabel =
      field === 'slug'
        ? t.edit.editSlugAria.replace('{slug}', tag.slug)
        : field === 'nameGl'
          ? t.edit.editGlAria.replace('{slug}', tag.slug)
          : t.edit.editEsAria.replace('{slug}', tag.slug);

    if (isEditingThis) {
      const previewSlug =
        field === 'slug' ? slugify(editingCell.value) || tag.slug : tag.slug;

      return (
        <div className="space-y-1.5 min-w-[180px]">
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={editingCell.value}
              onChange={(e) =>
                setEditingCell((prev) =>
                  prev ? { ...prev, value: e.target.value } : null
                )
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void saveEditing(tag);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  cancelEditing();
                }
              }}
              disabled={isSavingEdit}
              aria-label={ariaLabel}
              autoFocus
              className={`w-full px-2 py-1 text-xs bg-surface border border-gold text-charcoal focus:outline-none ${
                field === 'slug' ? 'font-mono' : 'font-sans'
              }`}
            />
            <button
              type="button"
              onClick={() => void saveEditing(tag)}
              disabled={isSavingEdit}
              className="px-2 py-1 text-[11px] font-sans font-bold uppercase tracking-wider border border-charcoal bg-charcoal text-parchment hover:bg-gold hover:border-gold hover:text-charcoal transition-colors disabled:opacity-50 cursor-pointer shrink-0"
            >
              {isSavingEdit ? t.edit.saving : t.edit.save}
            </button>
            <button
              type="button"
              onClick={cancelEditing}
              disabled={isSavingEdit}
              className="px-2 py-1 text-[11px] font-sans font-bold uppercase tracking-wider border border-lines text-charcoal/70 hover:text-charcoal hover:border-charcoal transition-colors disabled:opacity-50 cursor-pointer shrink-0"
            >
              {t.edit.cancel}
            </button>
          </div>
          {field === 'slug' && (
            <p className="text-[11px] font-sans text-charcoal/65 leading-snug">
              {t.edit.slugUrlNote
                .replace('{lang}', lang)
                .replace('{slug}', previewSlug)}
            </p>
          )}
          {editError && (
            <p role="alert" className="text-[11px] font-sans text-red-700 dark:text-red-300">
              {editError}
            </p>
          )}
        </div>
      );
    }

    const displayValue = tag[field] || '—';

    if (!canUpdate) {
      return (
        <span className={field === 'slug' ? 'font-mono text-xs text-charcoal/80' : 'text-sm text-charcoal'}>
          {displayValue}
        </span>
      );
    }

    return (
      <button
        type="button"
        onClick={() => startEditing(tag, field)}
        aria-label={ariaLabel}
        title={t.edit.clickToEdit}
        className={`text-left w-full px-1.5 py-0.5 -mx-1.5 border border-transparent hover:border-lines hover:bg-surface transition-colors cursor-pointer ${
          field === 'slug' ? 'font-mono text-xs text-charcoal/80' : 'font-sans text-sm text-charcoal'
        }`}
      >
        {displayValue}
      </button>
    );
  };

  const deleteDisplayName = deleteTarget
    ? (lang === 'es' ? deleteTarget.nameEs || deleteTarget.nameGl : deleteTarget.nameGl || deleteTarget.nameEs) ||
      deleteTarget.slug
    : '';

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-baseline gap-3">
          <h2 className="font-serif text-xl font-bold text-charcoal">{t.title}</h2>
          <span className="text-xs font-mono text-charcoal/60 border border-lines bg-surface px-2 py-0.5">
            {t.totalCount.replace('{count}', String(totalCount))}
          </span>
        </div>
        <AdminSearchBar lang={lang} placeholder={t.searchPlaceholder} />
      </div>

      {/* Hidden HTML5 form target for top-of-table creation inputs */}
      {canCreate && (
        <form id={createFormId} onSubmit={handleCreateSubmit} className="sr-only" />
      )}

      {createError && (
        <div
          role="alert"
          className="border border-red-500/40 bg-red-500/5 px-4 py-2.5 text-xs font-sans text-red-700 dark:text-red-300"
        >
          {createError}
        </div>
      )}

      {/* Out-of-range page fallback */}
      {isOutOfRange ? (
        <div className="border border-lines bg-surface p-8 text-center space-y-3">
          <p className="font-sans text-sm text-charcoal/70">{paginationDict.outOfRange}</p>
          <Link
            href={buildAdminPageHref(basePath, searchParams, 1)}
            className="inline-block px-4 py-2 text-xs font-sans font-bold uppercase tracking-[0.14em] border border-charcoal bg-charcoal text-parchment hover:bg-gold hover:border-gold hover:text-charcoal transition-colors"
          >
            {paginationDict.backToFirstPage}
          </Link>
        </div>
      ) : (
        <div className="overflow-x-auto border border-lines bg-parchment">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-lines bg-surface text-[11px] font-sans font-bold uppercase tracking-[0.14em] text-charcoal/65">
                <th className="px-4 py-3">{t.columns.slug}</th>
                <th className="px-4 py-3">{t.columns.gl}</th>
                <th className="px-4 py-3">{t.columns.es}</th>
                <th className="px-4 py-3 text-right">{t.columns.usage}</th>
                {canDelete && <th className="px-4 py-3 text-right">{t.columns.actions}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-lines">
              {/* Compact top-of-table creation row */}
              {canCreate && (
                <tr className="bg-surface/60">
                  <td className="px-4 py-2.5 align-middle">
                    <input
                      type="text"
                      form={createFormId}
                      value={newSlug}
                      onChange={(e) => setNewSlug(e.target.value)}
                      placeholder={t.create.slugPlaceholder}
                      aria-label={t.create.slugAria}
                      disabled={isCreating}
                      className="w-full min-w-[140px] px-2.5 py-1.5 text-xs font-mono bg-parchment border border-lines text-charcoal placeholder:text-charcoal/40 focus:border-gold focus:outline-none disabled:opacity-50"
                    />
                  </td>
                  <td className="px-4 py-2.5 align-middle">
                    <input
                      type="text"
                      form={createFormId}
                      value={newNameGl}
                      onChange={(e) => setNewNameGl(e.target.value)}
                      placeholder={t.create.glPlaceholder}
                      aria-label={t.create.glAria}
                      disabled={isCreating}
                      className="w-full min-w-[150px] px-2.5 py-1.5 text-xs font-sans bg-parchment border border-lines text-charcoal placeholder:text-charcoal/40 focus:border-gold focus:outline-none disabled:opacity-50"
                    />
                  </td>
                  <td className="px-4 py-2.5 align-middle">
                    <input
                      type="text"
                      form={createFormId}
                      value={newNameEs}
                      onChange={(e) => setNewNameEs(e.target.value)}
                      placeholder={t.create.esPlaceholder}
                      aria-label={t.create.esAria}
                      disabled={isCreating}
                      className="w-full min-w-[150px] px-2.5 py-1.5 text-xs font-sans bg-parchment border border-lines text-charcoal placeholder:text-charcoal/40 focus:border-gold focus:outline-none disabled:opacity-50"
                    />
                  </td>
                  <td className="px-4 py-2.5 align-middle text-right" colSpan={canDelete ? 2 : 1}>
                    <button
                      type="submit"
                      form={createFormId}
                      disabled={isCreating}
                      className="px-3 py-1.5 text-[11px] font-sans font-bold uppercase tracking-[0.14em] border border-charcoal bg-charcoal text-parchment hover:bg-gold hover:border-gold hover:text-charcoal transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      {isCreating ? t.create.creating : t.create.submit}
                    </button>
                  </td>
                </tr>
              )}

              {/* Empty state row */}
              {tags.length === 0 ? (
                <tr>
                  <td
                    colSpan={canDelete ? 5 : 4}
                    className="px-4 py-10 text-center text-sm font-sans text-charcoal/60"
                  >
                    {searchQuery ? paginationDict.noResults : t.empty}
                  </td>
                </tr>
              ) : (
                tags.map((tag) => (
                  <tr key={tag.id} className="hover:bg-surface/40 transition-colors">
                    <td className="px-4 py-3 align-top">{renderEditableCell(tag, 'slug')}</td>
                    <td className="px-4 py-3 align-top">{renderEditableCell(tag, 'nameGl')}</td>
                    <td className="px-4 py-3 align-top">{renderEditableCell(tag, 'nameEs')}</td>
                    <td className="px-4 py-3 align-top text-right font-mono text-xs text-charcoal/75 whitespace-nowrap">
                      {tag.usageCount > 0 ? (
                        <Link
                          href={`/${lang}/articulos?tag=${encodeURIComponent(tag.slug)}`}
                          className="underline decoration-lines hover:decoration-gold hover:text-charcoal transition-colors"
                        >
                          {tag.usageCount}
                        </Link>
                      ) : (
                        <span>{tag.usageCount}</span>
                      )}
                    </td>
                    {canDelete && (
                      <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteTarget(tag);
                          }}
                          className="px-2.5 py-1 text-[11px] font-sans font-bold uppercase tracking-[0.12em] border border-red-500/40 text-red-700 dark:text-red-300 hover:bg-red-600 hover:text-white hover:border-red-600 transition-colors cursor-pointer"
                        >
                          {t.delete.button}
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Offset pagination */}
      {totalPages > 1 && !isOutOfRange && (
        <div className="flex items-center justify-between gap-4 pt-2 text-xs font-sans">
          <p className="text-charcoal/65 font-mono">
            {paginationDict.pageOf
              .replace('{page}', String(page))
              .replace('{total}', String(totalPages))}
          </p>
          <div className="flex items-center gap-2">
            {page > 1 ? (
              <Link
                href={buildAdminPageHref(basePath, searchParams, page - 1)}
                className="px-3 py-1.5 border border-lines bg-surface text-charcoal hover:border-charcoal transition-colors font-bold uppercase tracking-[0.12em]"
              >
                {paginationDict.previous}
              </Link>
            ) : (
              <span className="px-3 py-1.5 border border-lines text-charcoal/35 font-bold uppercase tracking-[0.12em]">
                {paginationDict.previous}
              </span>
            )}
            {page < totalPages ? (
              <Link
                href={buildAdminPageHref(basePath, searchParams, page + 1)}
                className="px-3 py-1.5 border border-lines bg-surface text-charcoal hover:border-charcoal transition-colors font-bold uppercase tracking-[0.12em]"
              >
                {paginationDict.next}
              </Link>
            ) : (
              <span className="px-3 py-1.5 border border-lines text-charcoal/35 font-bold uppercase tracking-[0.12em]">
                {paginationDict.next}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Contextual delete confirmation modal */}
      <AdminConfirmModal
        open={deleteTarget !== null}
        lang={lang}
        variant="danger"
        eyebrow={t.delete.eyebrow}
        title={t.delete.title.replace('{name}', deleteDisplayName)}
        description={t.delete.description}
        impactItems={
          deleteTarget
            ? [
                { label: t.delete.impactSlug, value: deleteTarget.slug },
                { label: t.delete.impactAttached, value: deleteTarget.usageCount },
              ]
            : undefined
        }
        confirmLabel={t.delete.confirm}
        isPending={isDeleting}
        errorMessage={deleteError}
        onClose={() => {
          setDeleteTarget(null);
          setDeleteError(null);
        }}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
