/**
 * Menu beranda per peran (peran dikirim server saat login).
 */
import type { Role } from '../../sync/contract';
import type { TranslationKey } from '../../i18n/id';

export type MenuKey =
  | 'attendance'
  | 'assignment'
  | 'harvest'
  | 'verification'
  | 'transport'
  | 'upkeep'
  | 'fertilization'
  | 'approval'
  | 'daily_report'
  | 'inspection'
  | 'findings'
  | 'summary'
  | 'material_request'
  | 'map'
  | 'sync';

export interface MenuItem {
  key: MenuKey;
  label: TranslationKey;
  /** Nama ikon MaterialCommunityIcons. */
  icon: string;
  roles: readonly Role[] | 'all';
  /** Tahap pengembangan saat modul tersedia. */
  stage: number;
  /** Rute layar modul bila sudah tersedia. */
  route?:
    | '/attendance'
    | '/assignment'
    | '/sync'
    | '/harvest'
    | '/verification'
    | '/transport'
    | '/maintenance'
    | '/fertilization'
    | '/approval'
    | '/daily-report'
    | '/inspection'
    | '/findings'
    | '/summary'
    | '/material-request'
    | '/map';
}

/** Peran yang melihat menu inspeksi & temuan; template menentukan jenis inspeksi yang boleh dibuat tiap peran. */
const INSPECTION_ROLES: readonly Role[] = ['inspektur', 'asisten', 'mandor_panen', 'mandor_rawat', 'kerani_panen', 'kerani_rawat'];

export const MENU: readonly MenuItem[] = [
  { key: 'attendance', icon: 'account-check', label: 'menu.attendance', roles: ['mandor_panen', 'mandor_rawat', 'kerani_panen', 'kerani_rawat'], stage: 4, route: '/attendance' },
  { key: 'assignment', icon: 'clipboard-account', label: 'menu.assignment', roles: ['mandor_panen', 'mandor_rawat'], stage: 4, route: '/assignment' },
  { key: 'harvest', icon: 'palm-tree', label: 'menu.harvest', roles: ['mandor_panen', 'kerani_panen'], stage: 5, route: '/harvest' },
  { key: 'verification', icon: 'clipboard-check', label: 'menu.verification', roles: ['mandor_panen', 'kerani_panen', 'mandor_rawat', 'kerani_rawat'], stage: 5, route: '/verification' },
  { key: 'transport', icon: 'truck', label: 'menu.transport', roles: ['kerani_transport'], stage: 6, route: '/transport' },
  { key: 'upkeep', icon: 'sprout', label: 'menu.upkeep', roles: ['mandor_rawat', 'kerani_rawat'], stage: 7, route: '/maintenance' },
  { key: 'fertilization', icon: 'sack', label: 'menu.fertilization', roles: ['mandor_rawat', 'kerani_rawat'], stage: 7, route: '/fertilization' },
  { key: 'approval', icon: 'check-decagram', label: 'menu.approval', roles: ['asisten'], stage: 8, route: '/approval' },
  { key: 'daily_report', icon: 'file-document-edit', label: 'menu.dailyReport', roles: ['mandor_panen', 'mandor_rawat', 'asisten'], stage: 8, route: '/daily-report' },
  { key: 'inspection', icon: 'clipboard-check-outline', label: 'menu.inspection', roles: INSPECTION_ROLES, stage: 9, route: '/inspection' },
  { key: 'findings', icon: 'alert-circle-check', label: 'menu.findings', roles: INSPECTION_ROLES, stage: 9, route: '/findings' },
  { key: 'material_request', icon: 'package-variant', label: 'menu.materialRequest', roles: ['mandor_rawat'], stage: 11, route: '/material-request' },
  { key: 'summary', icon: 'view-dashboard', label: 'menu.summary', roles: ['asisten', 'manajer'], stage: 10, route: '/summary' },
  { key: 'map', icon: 'map-legend', label: 'menu.map', roles: 'all', stage: 12, route: '/map' },
  { key: 'sync', icon: 'sync', label: 'menu.sync', roles: 'all', stage: 3, route: '/sync' },
];

export function menuForRoles(roles: readonly Role[]): MenuItem[] {
  return MENU.filter((m) => m.roles === 'all' || m.roles.some((r) => roles.includes(r)));
}

export function canAccess(key: MenuKey, roles: readonly Role[]): boolean {
  return menuForRoles(roles).some((m) => m.key === key);
}
