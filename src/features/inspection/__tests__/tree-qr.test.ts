import { parseTreeQr } from '../tree-qr';

describe('QR pokok sawit', () => {
  it('membaca kode dasar dan sisipan', () => {
    expect(parseTreeQr('TREE-SM1-D02-012-034')).toEqual({
      code: 'TREE-SM1-D02-012-034',
      estateCode: 'SM1',
      blockCode: 'D02',
      rowNo: 12,
      treeNo: 34,
      replant: 0,
    });
    expect(parseTreeQr(' tree-sm1-d02-012-034-s2 \n')).toMatchObject({ code: 'TREE-SM1-D02-012-034-S2', replant: 2 });
  });

  it('menolak QR lain dan kode rusak', () => {
    for (const raw of ['XSM1|HT|x', 'TREE-SM1-D02-12-34', 'TREE-SM 1-D02-012-034', 'SEED-SEED2026-000145', 'TREE-SM1-D02-012-034-X1', '']) {
      expect(parseTreeQr(raw)).toBeNull();
    }
  });
});
