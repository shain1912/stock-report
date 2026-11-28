import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildReport, dateKey, mergeRemote, parseEntry, reportText } from '../src/logic.js';

test('클라우드 병합: 올라간 기록은 synced, 다른 폰 기록은 추가, 다른 폰에서 지운 기록은 제거', () => {
  const local = [
    { id: 'a', ts: 1, text: 'A', synced: false }, // not uploaded yet -> kept
    { id: 'b', ts: 2, text: 'B', synced: false }, // just uploaded -> becomes synced
    { id: 'c', ts: 3, text: 'C', synced: true }, //  deleted on another phone -> removed
  ];
  const remote = [
    { id: 'b', ts: '2', text: 'B', qty: null, tags: [] },
    { id: 'd', ts: '4', text: 'D', qty: '5', tags: null }, // from another phone
    { id: 'e', ts: '5', text: 'E', qty: null, tags: [] }, //  deleted here, delete still pending
  ];
  const merged = mergeRemote(local, remote, ['e']);
  assert.deepEqual(merged.map((m) => [m.id, !!m.synced]), [['a', false], ['b', true], ['d', true]]);
  const d = merged.find((m) => m.id === 'd');
  assert.equal(d.qty, 5);
  assert.equal(d.ts, 4);
  assert.deepEqual(d.tags, []);
});

test('예전 형식(synced 필드 없음) 기록은 지워지지 않고 업로드 대상이 된다', () => {
  const merged = mergeRemote([{ id: 'old', ts: 1, text: 'x' }], []);
  assert.equal(merged.length, 1);
  assert.ok(!merged[0].synced);
});

test('입고/출고/재고 키워드와 수량·단위를 분리한다', () => {
  assert.deepEqual(
    pick(parseEntry('입고 사과 10박스 #거래처A')),
    { type: 'in', item: '사과', qty: 10, unit: '박스', tags: ['거래처A'] },
  );
  assert.equal(parseEntry('출고 사과 3박스').type, 'out');
  assert.equal(parseEntry('재고 사과 27박스').type, 'stock');
  assert.equal(parseEntry('in apple 5').type, 'in');
});

test('품목명에 숫자가 섞여도 마지막 숫자만 수량으로 본다', () => {
  const e = parseEntry('입고 아이폰 15 케이스 20개');
  assert.equal(e.item, '아이폰 15 케이스');
  assert.equal(e.qty, 20);
});

test('종류 키워드 없이 품목+수량이면 재고, 수량이 없으면 메모', () => {
  assert.equal(parseEntry('배 40').type, 'stock');
  assert.equal(parseEntry('배 납품 지연 #거래처B').type, 'memo');
  assert.equal(parseEntry('출고 사과').type, 'memo');
});

test('선택한 종류 버튼이 자동 판별보다 우선한다', () => {
  assert.equal(parseEntry('사과 10', 'in').type, 'in');
});

test('일일보고는 품목별로 합산하고 재고는 마지막 값을 쓴다', () => {
  const t = new Date('2026-11-28T09:00:00').getTime();
  const entries = ['입고 사과 10박스', '출고 사과 3박스', '재고 사과 20박스', '재고 사과 27박스', '메모 점검 완료']
    .map((s, i) => ({ id: i, ts: t + i * 60000, ...parseEntry(s) }));
  entries.push({ id: 'other-day', ts: t - 86400000, ...parseEntry('입고 사과 99박스') });

  const r = buildReport(entries, dateKey(t));
  assert.equal(r.totals.entries, 5);
  assert.deepEqual(r.rows, [{ item: '사과', unit: '박스', in: 10, out: 3, stock: 27 }]);
  assert.equal(r.memos.length, 1);
  assert.match(reportText(r), /사과: 입고 10박스 \/ 출고 3박스 \/ 재고 27박스/);
});

const pick = ({ type, item, qty, unit, tags }) => ({ type, item, qty, unit, tags });
