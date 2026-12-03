/**
 * Pemeriksa kontrak: respons server Odoo (xerpium_sawit_mobile) divalidasi dengan skema zod aplikasi
 * (src/sync/contract), sehingga ketidakcocokan server–HP ketahuan sebelum APK disebar.
 *
 * Pemakaian (dari folder mock-server/):
 *   npm run contract-check -- --dir <folder>
 *       Validasi respons rekaman test Odoo test_e2e_api (env XSM_CONTRACT_DUMP): file JSON {schema, body}.
 *   XSM_LOGIN=... XSM_PASSWORD=... npm run contract-check -- --base https://erp.example.com/xsm/v1
 *       Panggil server sungguhan dengan akun HP (kredensial hanya dari environment, tidak dicetak) dan validasi
 *       semua endpoint baca yang dipakai HP: auth, refresh, master (semua halaman), workplan, status, kehadiran,
 *       verifikasi/approval/ringkasan sesuai peran, heartbeat, dan format error.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import type { z } from 'zod';

import {
  approvalsPostResponseSchema,
  approvalsResponseSchema,
  authTokenResponseSchema,
  errorResponseSchema,
  heartbeatResponseSchema,
  masterResponseSchema,
  photoUploadResponseSchema,
  presentWorkersResponseSchema,
  summaryResponseSchema,
  transactionsResponseSchema,
  transactionStatusResponseSchema,
  verificationsResponseSchema,
  workplanResponseSchema,
} from '../../src/sync/contract';

/** Nama skema di rekaman test Odoo → skema zod aplikasi. */
export const SCHEMAS: Record<string, z.ZodType> = {
  authTokenResponse: authTokenResponseSchema,
  masterResponse: masterResponseSchema,
  workplanResponse: workplanResponseSchema,
  transactionsResponse: transactionsResponseSchema,
  transactionStatusResponse: transactionStatusResponseSchema,
  photoUploadResponse: photoUploadResponseSchema,
  approvalsResponse: approvalsResponseSchema,
  approvalsPostResponse: approvalsPostResponseSchema,
  verificationsResponse: verificationsResponseSchema,
  presentWorkersResponse: presentWorkersResponseSchema,
  summaryResponse: summaryResponseSchema,
  heartbeatResponse: heartbeatResponseSchema,
  errorResponse: errorResponseSchema,
};

export interface CheckResult {
  name: string;
  ok: boolean;
  issues: string[];
}

export function check(name: string, schemaName: string, body: unknown): CheckResult {
  const schema = SCHEMAS[schemaName];
  if (!schema) return { name, ok: false, issues: [`skema tidak dikenal: ${schemaName}`] };
  const parsed = schema.safeParse(body);
  return {
    name,
    ok: parsed.success,
    issues: parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
  };
}

export function checkDir(dir: string): CheckResult[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => {
      const { schema, body } = JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as { schema: string; body: unknown };
      return check(f.replace(/\.json$/, ''), schema, body);
    });
}

async function checkLive(base: string, login: string, password: string): Promise<CheckResult[]> {
  const out: CheckResult[] = [];
  const call = async (name: string, schemaName: string, method: string, route: string, token?: string, body?: unknown) => {
    const res = await fetch(`${base}${route}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json: unknown = await res.json();
    out.push(check(name, res.ok ? schemaName : 'errorResponse', json));
    if (!res.ok) out[out.length - 1]!.issues.unshift(`HTTP ${res.status}`);
    return { ok: res.ok, json: json as Record<string, unknown> };
  };

  const auth = await call('auth/token', 'authTokenResponse', 'POST', '/auth/token', undefined, {
    login,
    password,
    device_id: 'contract-check',
    device_model: 'contract-check',
    app_version: 'contract-check',
  });
  if (!auth.ok) return out;
  const refreshed = await call('auth/refresh', 'authTokenResponse', 'POST', '/auth/refresh', undefined, { refresh_token: auth.json.refresh_token });
  const token = String((refreshed.ok ? refreshed.json : auth.json).access_token);
  const user = auth.json.user as { roles: string[]; afdeling_ids: number[] };
  const today = new Date().toISOString().slice(0, 10);

  let cursor: string | null = null;
  for (let page = 1; page <= 50; page++) {
    const route: string = cursor ? `/master?since=${encodeURIComponent(cursor)}` : '/master';
    const r = await call(`master (halaman ${page})`, 'masterResponse', 'GET', route, token);
    if (!r.ok || !r.json.has_more) break;
    cursor = String(r.json.cursor);
  }
  await call('workplan', 'workplanResponse', 'GET', `/workplan?date=${today}`, token);
  await call('transactions/status', 'transactionStatusResponse', 'GET', `/transactions/status?ids=${randomUUID()}`, token);
  const field = ['mandor_panen', 'kerani_panen', 'mandor_rawat', 'kerani_rawat'];
  if (user.roles.some((r) => field.includes(r))) await call('verifications', 'verificationsResponse', 'GET', '/verifications', token);
  if (user.roles.some((r) => [...field, 'asisten'].includes(r))) {
    await call('attendance/present', 'presentWorkersResponse', 'GET', `/attendance/present?date=${today}`, token);
  }
  if (user.roles.includes('asisten')) {
    for (const afd of user.afdeling_ids) await call(`approvals (afdeling ${afd})`, 'approvalsResponse', 'GET', `/approvals?afdeling_id=${afd}`, token);
  }
  if (user.roles.some((r) => r === 'asisten' || r === 'manajer')) {
    for (const afd of user.afdeling_ids) await call(`summary (afdeling ${afd})`, 'summaryResponse', 'GET', `/summary?date=${today}&afdeling_id=${afd}`, token);
  }
  await call('device/heartbeat', 'heartbeatResponse', 'POST', '/device/heartbeat', token, {
    app_version: 'contract-check',
    battery: null,
    pending_count: 0,
    last_sync_at: null,
  });
  await call('error (token salah)', 'errorResponse', 'GET', '/master', 'token-salah');
  return out;
}

function report(results: CheckResult[]): number {
  for (const r of results) {
    console.log(`${r.ok ? 'OK  ' : 'GAGAL'} ${r.name}`);
    for (const i of r.issues) console.log(`      ${i}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} respons sesuai kontrak aplikasi.`);
  return failed ? 1 : 0;
}

async function main() {
  const args = process.argv.slice(2);
  const arg = (flag: string) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const dir = arg('--dir');
  const base = arg('--base');
  if (dir) {
    process.exitCode = report(checkDir(dir));
    return;
  }
  if (base && process.env.XSM_LOGIN && process.env.XSM_PASSWORD) {
    process.exitCode = report(await checkLive(base.replace(/\/$/, ''), process.env.XSM_LOGIN, process.env.XSM_PASSWORD));
    return;
  }
  console.error('Pemakaian: --dir <folder>  atau  XSM_LOGIN=… XSM_PASSWORD=… --base <url /xsm/v1>');
  process.exitCode = 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) void main();
