import {
  requireAuthenticated,
  adminCredentials,
} from '../infrastructure/authSession.js';
import {
  createRepository,
  databaseConnectionUrl,
} from '../infrastructure/repositoryFactory.js';

class Invalid extends Error {}
function clean(value, max) {
  if (typeof value !== 'string') throw new Invalid('نوع داده معتبر نیست.');
  const s = value
    .trim()
    .replace(/\s+/gu, ' ')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) % 16));
  if (!s || s.length > max || /[\x00-\x1f]/.test(s))
    throw new Invalid('طول یا محتوای یکی از فیلدها معتبر نیست.');
  return s;
}
function yearOf(value) {
  if (!Number.isInteger(value) || value < 1300 || value > 1599)
    throw new Invalid('سال شمسی معتبر وارد کنید.');
  return value;
}
export const fields = [
  'prior',
  'proposal',
  'approved',
  'allocated',
  'spent',
  'committed',
];
export function validate(data) {
  if (!data || !Number.isSafeInteger(data.rev) || data.rev < 0)
    throw new Invalid('نسخه ردیف معتبر نیست.');
  const row = {
    year: yearOf(data.year),
    unit: clean(data.unit, 100),
    code: clean(data.code, 40),
    title: clean(data.title, 160),
    note: data.note?.trim?.() ? clean(data.note, 800) : '',
  };
  for (const key of fields) {
    if (key === 'prior' && data[key] === '') {
      row[key] = '';
      continue;
    }
    const s = clean(data[key], 36);
    if (
      !/^(?:\d+|\d{1,3}(?:[,٬]\d{3})+)$/.test(s) ||
      s.replace(/[,٬]/g, '').length > 24
    )
      throw new Invalid('مبالغ باید عدد صحیح نامنفی و حداکثر ۲۴ رقمی باشند.');
    row[key] = BigInt(s.replace(/[,٬]/g, '')).toString();
  }
  return row;
}
export function analyze(rows) {
  const totals = Object.fromEntries(
    [...fields, 'balance', 'shortfall'].map((k) => [k, 0n]),
  );
  const items = rows.map((row) => {
    const v = Object.fromEntries(fields.map((k) => [k, BigInt(row[k])]));
    for (const k of fields) totals[k] += v[k];
    const balance = v.allocated - v.spent - v.committed;
    totals.balance += balance;
    if (balance < 0n) totals.shortfall -= balance;
    const issues = [];
    if (v.allocated > v.approved) issues.push('تخصیص بیشتر از مصوب');
    if (balance < 0n) issues.push('کسری اعتبار پس از تعهدات');
    if (row.prior === '') issues.push('عملکرد سال قبل نامشخص');
    else if (!v.prior && v.proposal) issues.push('پیشنهاد با عملکرد قبلی صفر');
    else if (v.proposal * 10n > v.prior * 13n)
      issues.push('رشد پیشنهاد بیش از ۳۰٪');
    return { ...row, balance: String(balance), issues };
  });
  return {
    items,
    totals: Object.fromEntries(
      Object.entries(totals).map(([k, v]) => [k, String(v)]),
    ),
  };
}
export async function budgetApi(req, res, send) {
  res.setHeader('Cache-Control', 'private, no-store');
  const user = requireAuthenticated(req, res);
  if (!user) return;
  if (user.role !== 'system_admin' || user.u !== adminCredentials().username)
    return send(res, 403, { message: 'دسترسی محدود به مدیر سامانه است.' });
  try {
    const url = new URL(req.url, 'http://local');
    const write = req.method === 'POST';
    if (!write && req.method !== 'GET')
      return send(res, 405, { message: 'روش نامعتبر است.' });
    if (write) {
      const origin = req.headers.origin;
      if (
        !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '') ||
        !origin ||
        new URL(origin).host !== req.headers.host ||
        req.headers['sec-fetch-site'] === 'cross-site'
      )
        return send(res, 403, { message: 'مبدأ یا قالب درخواست معتبر نیست.' });
    }
    const data =
      write && typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const row = write ? validate(data) : null;
    const year = row?.year ?? yearOf(Number(url.searchParams.get('year')));
    if (!databaseConnectionUrl() || !process.env.ADMIN_PASSWORD)
      return send(res, 503, {
        message: 'پایگاه داده دائمی و رمز اختصاصی مدیر باید تنظیم شوند.',
      });
    const sql = await createRepository().client();
    if (write) {
      const saved =
        await sql`insert into sina_budget.revisions(fiscal,unit,code,rev,payload,actor)
        select ${year},${row.unit},${row.code},${data.rev + 1},${sql.json(row)},${user.u}
        where ${data.rev}::integer=(select coalesce(max(rev),0) from sina_budget.revisions
          where fiscal=${year} and unit=${row.unit} and code=${row.code})
        on conflict do nothing returning rev`;
      if (!saved.length)
        return send(res, 409, {
          message:
            'ردیف تکراری یا نسخه قدیمی است. فهرست را دوباره بارگذاری کنید.',
        });
      return send(res, 201, { rev: saved[0].rev });
    }
    const records =
      await sql`select distinct on(unit,code) payload,rev,actor,changed_at
      from sina_budget.revisions where fiscal=${year} order by unit,code,rev desc`;
    return send(
      res,
      200,
      analyze(records.map(({ payload, ...meta }) => ({ ...payload, ...meta }))),
    );
  } catch (e) {
    if (
      e instanceof Invalid ||
      e instanceof SyntaxError ||
      e.code === 'ERR_INVALID_URL'
    )
      return send(res, 400, {
        message: e instanceof Invalid ? e.message : 'درخواست معتبر نیست.',
      });
    return send(res, 500, {
      message:
        'دسترسی به داده‌های بودجه ممکن نشد. اتصال و نصب جدول بودجه را بررسی کنید.',
    });
  }
}
