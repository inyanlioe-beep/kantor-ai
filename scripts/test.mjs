// Tes logika kantor: node scripts/test.mjs
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const O = (await runnerImport(path.join(root, 'src/office.ts'), { root, configFile: false, cacheDir: path.join(os.tmpdir(), 'kantor-vite'), logLevel: 'error' })).module;

let n = 0;
const t = (name, fn) => {
  fn();
  n++;
};
t('jadwal pagi, laporan, belajar, libur', () => {
  assert.equal(O.agentDoing('raka', 1, '07:57').label, 'radar tender…');
  assert.equal(O.agentDoing('riska', 1, '07:32').activity, 'kerja');
  assert.equal(O.agentDoing('esok', 1, '15:50').activity, 'laporan');
  assert.equal(O.agentDoing('lita', 6, '21:00').activity, 'belajar');
  assert.equal(O.agentDoing('raka', 1, '10:00').activity, 'siaga');
  assert.equal(O.agentDoing('raka', 1, '23:00').activity, 'pulang');
  assert.equal(O.agentDoing('raka', 6, '07:57').activity, 'pulang');
  assert.equal(O.agentDoing('raka', 6, '07:57', true).activity, 'kerja');
});
t('timelapse tiga babak, berulang', () => {
  assert.equal(O.LAPSE_SECONDS, 30);
  assert.equal(O.lapseAt(0).time, '07:28');
  assert.equal(O.lapseAt(16).act, 1);
  assert.equal(O.lapseAt(30).time, '07:28');
});
t('agen santai pergi dan kembali', () => {
  const seen = new Set();
  for (let x = 0; x < 48; x += 0.5) seen.add(O.idleAt('raka', x).spot);
  assert.ok(seen.has('meja') && seen.size >= 3);
});
t('meja dan Mission Board', () => {
  const desks = O.officeDesks(1, '10:00');
  assert.equal(desks.length, 6);
  assert.ok(desks.every((d) => d.bubble));
  assert.ok(O.missionBoard(desks).items.length >= 4);
});
t('parameter URL', () => {
  assert.deepEqual(O.params(new URLSearchParams('timelapse=1&rekam=1&jam=08.10')), { lapse: true, rec: true, time: '08:10', alwaysWork: true });
});
t('meja Manager AI dan jumlah pekerjaan paralel hanya muncul saat tersambung', () => {
  const manager = { run: { status: 'running', team: { steps: ['running', 'running', 'pending'].map((status) => ({ status })) } } };
  const desks = O.officeDesks(1, '09:00', false, { manager });
  assert.equal(desks.length, 7);
  assert.equal(desks.find((d) => d.agen.key === 'manager').doing.label, 'mengoordinasikan 2 agen');
  assert.equal(O.officeDesks(1, '09:00').some((d) => d.agen.key === 'manager'), false);
});
t('status nyata menggantikan demo dan metrik dibaca dari laporan backend', () => {
  const agents = { gilang: {
    run: { status: 'running' },
    report: { ringkasan: 'Laporan nyata', menunggu: ['Pilih fokus'], angka: [{ label: 'Sumber riset', nilai: '3 sumber' }] },
  } };
  const desks = O.officeDesks(7, '23:00', false, agents);
  const gilang = desks.find((d) => d.agen.key === 'gilang');
  assert.equal(gilang.doing.activity, 'kerja');
  assert.equal(gilang.doing.live, true);
  assert.equal(gilang.bubble, 'Laporan nyata');
  assert.deepEqual(gilang.urgent, []);
  assert.ok(O.missionBoard(desks).metrics.some((m) => m.name === 'Gilang' && m.nilai === '3 sumber'));
  const empty = O.officeDesks(1, '08:12', false, { gilang: { run: null, report: null } }).find((d) => d.agen.key === 'gilang');
  assert.equal(empty.bubble, null);
  assert.equal(empty.doing.activity, 'siaga');
  assert.deepEqual(empty.urgent, []);
});
t('semua agen memakai status dan laporan sendiri; penyusun draf mendapat animasi laporan', () => {
  const keys = ['raka', 'sekar', 'gilang', 'riska', 'esok', 'lita'];
  const agents = Object.fromEntries(keys.map((key) => [key, { run: { status: 'running' }, report: { ringkasan: `Hasil ${key}` } }]));
  const desks = O.officeDesks(7, '23:00', false, agents);
  assert.ok(desks.every((d) => d.doing.live && d.bubble === `Hasil ${d.agen.key}`));
  for (const desk of desks) assert.equal(desk.doing.activity, ['riska', 'esok', 'lita'].includes(desk.agen.key) ? 'laporan' : 'kerja');
});
const G = (await runnerImport(path.join(root, 'src/gaya/daftar.ts'), { root, configFile: false, cacheDir: path.join(os.tmpdir(), 'kantor-vite'), logLevel: 'error' })).module;
t('16 gaya + asli, urutan pilihan gaya', () => {
  assert.equal(G.DAFTAR_GAYA.length, 17);
  assert.equal(new Set(G.DAFTAR_GAYA.map((g) => g.id)).size, 17);
  assert.equal(G.DAFTAR_GAYA.filter((g) => g.jenis === 'paduan').length, 9);
  assert.equal(G.gayaAwal('clay', 'voxel', 'asli'), 'clay');
  assert.equal(G.gayaAwal('ngawur', 'voxel', 'asli'), 'voxel');
  assert.equal(G.gayaAwal(null, null, 'taman'), 'taman');
  assert.equal(G.gayaAwal(null, 'x', 'y'), 'asli');
  assert.equal(G.cariGaya('ngawur').id, 'asli');
});
console.log(`${n} tes lulus`);
