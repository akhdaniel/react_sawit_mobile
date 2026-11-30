import { canAccess, menuForRoles } from '@/features/menu/menu';

const keys = (r: Parameters<typeof menuForRoles>[0]) => menuForRoles(r).map((m) => m.key);

describe('menu per peran', () => {
  it('mandor panen', () => {
    expect(keys(['mandor_panen'])).toEqual(['attendance', 'assignment', 'harvest', 'verification', 'daily_report', 'inspection', 'findings', 'map', 'sync']);
  });
  it('inspektur hanya inspeksi, temuan, dan sinkron', () => {
    expect(keys(['inspektur'])).toEqual(['inspection', 'findings', 'map', 'sync']);
    expect(canAccess('findings', ['kerani_panen'])).toBe(true);
  });
  it('kerani transport hanya SPB + sinkron', () => {
    expect(keys(['kerani_transport'])).toEqual(['transport', 'map', 'sync']);
  });
  it('asisten mendapat persetujuan', () => {
    expect(keys(['asisten'])).toContain('approval');
    expect(canAccess('harvest', ['asisten'])).toBe(false);
  });
  it('ringkasan harian untuk asisten; manajer hanya ringkasan dan sinkron', () => {
    expect(keys(['asisten'])).toContain('summary');
    expect(keys(['manajer'])).toEqual(['summary', 'map', 'sync']);
    expect(canAccess('summary', ['mandor_panen'])).toBe(false);
  });
  it('permintaan material hanya mandor rawat', () => {
    expect(keys(['mandor_rawat'])).toContain('material_request');
    expect(canAccess('material_request', ['kerani_rawat'])).toBe(false);
    expect(canAccess('material_request', ['asisten'])).toBe(false);
  });
  it('gabungan peran tanpa duplikat', () => {
    const k = keys(['mandor_panen', 'mandor_rawat']);
    expect(new Set(k).size).toBe(k.length);
    expect(k).toEqual(expect.arrayContaining(['harvest', 'upkeep']));
  });
  it('peta kebun untuk semua peran', () => {
    expect(canAccess('map', ['mandor_panen'])).toBe(true);
    expect(canAccess('map', ['kerani_transport'])).toBe(true);
  });
  it('tanpa peran tetap bisa sinkron', () => {
    expect(keys([])).toEqual(['map', 'sync']);
  });
});
