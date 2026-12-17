import test from 'node:test';
import assert from 'node:assert/strict';
import { validate, analyze, budgetApi } from '../src/application/budget.js';
import {
  createSession,
  AUTH_COOKIE_NAME,
} from '../src/infrastructure/authSession.js';
const seed = {
  year: 1405,
  unit: 'مالي',
  code: '۰۱',
  rev: 0,
  title: 'آموزش',
  prior: '۱۰۰',
  proposal: '130',
  approved: '200',
  allocated: '150',
  spent: '110',
  committed: '50',
};
test('normalize Persian and Arabic input without losing code zeros', () => {
  const row = validate({ ...seed, spent: '١۲٬۳۴۵' });
  assert.deepEqual([row.spent, row.unit, row.code], ['12345', 'مالی', '01']);
});
test('reject invalid amounts and keys', () => {
  for (const spent of ['', '-1', '1,50', '1.2', '1e9', null, '1'.repeat(25)])
    assert.throws(() => validate({ ...seed, spent }));
  for (const patch of [
    { year: 2026 },
    { unit: ' ' },
    { rev: -1 },
    { title: '' },
  ])
    assert.throws(() => validate({ ...seed, ...patch }));
});
test('shortfalls cannot be offset by other rows', () => {
  const { items, totals } = analyze([
    validate(seed),
    validate({ ...seed, code: '2', allocated: '250' }),
  ]);
  assert.equal(totals.shortfall, '10');
  assert.equal(totals.balance, '80');
  assert.equal(items[0].issues.length, 1);
  assert.match(items[1].issues[0], /مصوب/);
});
test('prior unavailable, zero and above threshold have distinct explanations', () => {
  for (const [prior, pattern] of [
    ['', /نامشخص/],
    ['0', /صفر/],
    ['99', /رشد/],
  ])
    assert.match(
      analyze([validate({ ...seed, prior })]).items[0].issues.at(-1),
      pattern,
    );
});
test('precise rial arithmetic beyond safe integer range', () => {
  assert.equal(
    analyze([validate({ ...seed, allocated: '9007199254740993' })]).totals
      .balance,
    '9007199254740833',
  );
  assert.equal(analyze([]).totals.balance, '0');
});
async function call(headers = {}, method = 'GET') {
  const res = { setHeader() {}, end() {} };
  await budgetApi(
    { headers, method, url: '/api/v1/budget?year=1405', body: seed },
    res,
    (r, status) => (r.statusCode = status),
  );
  return res.statusCode;
}
test('require login and same-origin writes', async () => {
  assert.equal(await call(), 401);
  const cookie =
    AUTH_COOKIE_NAME +
    '=' +
    createSession(process.env.ADMIN_USERNAME || 'admin');
  assert.equal(
    await call(
      {
        cookie,
        host: 'local',
        origin: 'https://other',
        'content-type': 'application/json',
      },
      'POST',
    ),
    403,
  );
  assert.equal(await call({ cookie }, 'DELETE'), 405);
});
