import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { check, checkDir } from './contract-check';

const ST = '2026-10-18T02:00:00.000Z';

describe('pemeriksa kontrak', () => {
  it('menerima respons yang sesuai skema dan menunjuk field yang menyimpang', () => {
    const good = { date: '2026-10-18', items: [{ employee_id: 1, gang_id: 2, att_status: 'hadir', checked_out: false }], server_time: ST };
    assert.equal(check('ok', 'presentWorkersResponse', good).ok, true);
    const bad = check('salah', 'presentWorkersResponse', { ...good, items: [{ ...good.items[0], att_status: 'cuti' }] });
    assert.equal(bad.ok, false);
    assert.match(bad.issues[0]!, /^items\.0\.att_status/);
    assert.deepEqual(check('x', 'tidakAda', {}).issues, ['skema tidak dikenal: tidakAda']);
  });

  it('membaca rekaman test Odoo dari folder', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'xsm-contract-'));
    writeFileSync(path.join(dir, 'a_heartbeat.json'), JSON.stringify({ schema: 'heartbeatResponse', body: { ok: true, server_time: ST } }));
    writeFileSync(path.join(dir, 'b_error.json'), JSON.stringify({ schema: 'errorResponse', body: { error: { code: 'x' } } }));
    assert.deepEqual(
      checkDir(dir).map((r) => [r.name, r.ok]),
      [['a_heartbeat', true], ['b_error', false]],
    );
  });
});
