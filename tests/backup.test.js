import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBackup, readBackup, mergeTrips, mergePlaces, backupName } from '../backup.js';
const rows = [[0, 40.6, -8.6], [5, 40.601, -8.6], [9, 40.603, -8.601]];
const trip = (id, date, more = {}) => ({ id, name: 'Trabalho ' + id, date, duration: 9, length: 340, rows, ...more });
const settings = { below: 15, mirrorStops: false, saveMap: true, glass: false, cars: 'alfa', theme: 'dark', home: { name: 'Teste', p: [40.6, -8.6] } };

test('guardar e repor devolve tudo igual', () => {
  const trips = [trip('b', 20, { back: { rows, date: 30, limits: [[50, 1]] }, limits: [[50, 1], null], snap: [[40.6, -8.6]] }), trip('a', 10)];
  const places = [{ id: '1', name: 'Ginásio', p: [40.6, -8.6] }], got = readBackup(makeBackup(settings, trips, places));
  assert.deepEqual(got, { settings, trips, places, bad: 0 });
  assert.deepEqual(mergeTrips([], got.trips), { trips, added: 2 });
});
test('repor não apaga nem envelhece o que já cá está', () => {
  const mine = [trip('a', 50, { back: { rows, date: 5 } }), trip('c', 5)], theirs = [trip('a', 10, { back: { rows, date: 9 } }), trip('d', 7)];
  const { trips, added } = mergeTrips(mine, theirs), a = trips.find(t => t.id === 'a');
  assert.deepEqual(trips.map(t => t.id), ['a', 'd', 'c']); assert.equal(added, 1); assert.equal(a.date, 50); assert.equal(a.back.date, 9);
  assert.equal(mergeTrips(trips, theirs).added, 0);
});
test('recusa ficheiros errados e deixa de fora viagens estragadas', () => {
  for (const x of ['', 'olá', 'null', '[]', '{"app":"Outra","trips":[]}', '{"app":"OutRun"}']) assert.throws(() => readBackup(x), /não é uma cópia/);
  assert.throws(() => readBackup('{"app":"OutRun","format":2,"trips":[]}'), /mais recente/);
  const bad = [null, trip('x', 1, { rows: [] }), trip('y', 1, { rows: [[0, 1, 2], [1, 'a', 2], [2, 1, 2]] }), trip('z', 1, { back: { rows: 3 } })];
  const got = readBackup(makeBackup({ below: 900, cars: 'x', theme: 1, home: { name: 'a', p: [400, 0] }, outro: 1 }, [...bad, trip('ok', 1)]));
  assert.deepEqual(got.settings, {}); assert.equal(got.bad, 4); assert.deepEqual(got.trips.map(t => t.id), ['ok']);
});
test('nome do ficheiro', () => assert.equal(backupName(new Date(2026, 0, 5)), 'OutRun-copia-2026-01-05.json'));
test('favoritos: cópias antigas sem eles, estragados de fora e sem repetidos', () => {
  assert.deepEqual(readBackup('{"app":"OutRun","format":1,"trips":[]}').places, []);
  const a = { id: '1', name: 'Ginásio', p: [40.6, -8.6] }, b = { id: '2', name: 'Praia', p: [40.7, -8.7] };
  assert.deepEqual(readBackup(makeBackup({}, [], [a, null, { id: '3', name: 'x', p: [999, 0] }, { id: 4 }])).places, [a]);
  const mine = [{ ...a, name: 'Ginásio novo' }]; assert.deepEqual(mergePlaces(mine, [a, b, { ...b, id: '9' }]), [mine[0], b]);
});

test('cópia com o nome antigo da mota passa para a Virago', () => {
  for (const cars of ['piloto', 'virago']) assert.equal(readBackup(makeBackup({ cars }, [])).settings.cars, 'virago');
});
