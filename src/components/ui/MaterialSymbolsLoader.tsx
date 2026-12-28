'use client';

import { useEffect } from 'react';

export const MATERIAL_SYMBOLS_ICONS = [
  'account_circle',
  'add',
  'add_a_photo',
  'admin_panel_settings',
  'alternate_email',
  'arrow_back',
  'arrow_forward',
  'article',
  'badge',
  'check',
  'check_circle',
  'chevron_left',
  'chevron_right',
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
  'first_page',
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
  'inventory_2',
  'light_mode',
  'link',
  'location_on',
  'lock',
  'logout',
  'mail',
  'mail_off',
  'mark_email_read',
  'menu',
  'newspaper',
  'north_east',
  'open_in_new',
  'perm_media',
  'person',
  'person_search',
  'photo_camera',
  'photo_library',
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
