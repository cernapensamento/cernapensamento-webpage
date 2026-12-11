'use client';

import { useEffect } from 'react';

export const MATERIAL_SYMBOLS_ICONS = [
  'add',
  'add_a_photo',
  'alternate_email',
  'arrow_back',
  'arrow_forward',
  'article',
  'badge',
  'check',
  'check_circle',
  'close',
  'construction',
  'dark_mode',
  'delete',
  'delete_sweep',
  'download',
  'edit',
  'edit_square',
  'error',
  'expand_more',
  'format_align_justify',
  'format_bold',
  'format_italic',
  'format_list_bulleted',
  'format_list_numbered',
  'format_quote',
  'functions',
  'hourglass_top',
  'image',
  'info',
  'light_mode',
  'location_on',
  'lock',
  'logout',
  'mail',
  'menu',
  'newspaper',
  'north_east',
  'person',
  'person_search',
  'photo_camera',
  'picture_as_pdf',
  'progress_activity',
  'push_pin',
  'rate_review',
  'refresh',
  'search',
  'smart_display',
  'sync',
  'table',
  'table_chart',
  'translate',
  'upload_file',
  'visibility',
  'warning',
] as const;

export const MATERIAL_SYMBOLS_HREF = `https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&icon_names=${MATERIAL_SYMBOLS_ICONS.join(',')}&display=swap`;

export default function MaterialSymbolsLoader() {
  useEffect(() => {
    if (document.querySelector(`link[data-material-symbols="true"]`)) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = MATERIAL_SYMBOLS_HREF;
    link.dataset.materialSymbols = 'true';
    document.head.appendChild(link);
  }, []);

  return null;
}
