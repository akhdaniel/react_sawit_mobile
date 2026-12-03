/** Format ringkas jejak untuk kartu beranda dan peta. */
export const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

export const fmtKm = (km: number) => km.toFixed(1);
