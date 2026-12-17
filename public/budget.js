const labels = {
  prior: 'عملکرد سال قبل',
  proposal: 'پیشنهادی',
  approved: 'مصوب',
  allocated: 'تخصیص',
  spent: 'هزینه قطعی',
  committed: 'تعهد پرداخت‌نشده',
};
const fmt = (n) => (n === '' ? '—' : BigInt(n).toLocaleString('fa-IR'));
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const style = `
:host{display:block;color:#19354b;font:inherit;direction:rtl;min-width:0}
*{box-sizing:border-box}header,nav,footer{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
h2{font-size:21px;margin:6px 0}small,p{color:#526a80;font-size:13px}p{line-height:2}
button,input,select,textarea{font:inherit;font-size:14px;color:inherit;padding:9px 13px;border:1px solid #d5e0ea;border-radius:10px;background:white;max-width:100%}
button{cursor:pointer;font-weight:bold}button:hover{border-color:#00867f}button:disabled{opacity:.55}
.main{color:white;background:#096c67;border-color:#096c67}
header div{flex:1}nav{margin:22px 0 14px}nav input{width:7em}
section,form{border:1px solid #dbe5ed;background:white;border-radius:16px;overflow:hidden}
.cards,.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:12px;margin:14px 0}
article{border:1px solid #dbe5ed;background:white;border-radius:14px;padding:15px}
article b{display:block;font-size:18px;margin-top:8px;overflow-wrap:anywhere}
article:first-child,article:first-child small{background:#163951;color:white}
.warn{color:#a04012;background:#fff3e7}article.warn small{color:inherit}
.scroll{overflow:auto}table{border-collapse:collapse;white-space:nowrap;width:100%;font-size:13px;text-align:right}
td,th{padding:14px;border-bottom:1px solid #edf1f6}th{background:#f2f6fa}td small,td strong{display:block}
td button{color:#096c67}form{padding:18px;margin:14px 0}label{font-size:13px}label input,textarea{width:100%;margin-top:5px}
input:read-only{background:#eef3f6}footer{margin-top:14px}aside{padding:12px;border-radius:10px}aside:empty{display:none}
`;
async function request(path, body) {
  const res = await fetch(
    '/api/v1/budget' + path,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : { cache: 'no-store' },
  );
  const data = await res.json();
  if (!res.ok) throw Error(data.message || 'خطای ارتباط با سامانه');
  return data;
}
export function openBudget(ctx, back) {
  const host = document.createElement('div');
  ctx.replaceChildren(host);
  const root = host.attachShadow({ mode: 'open' });
  const $ = (s) => root.querySelector(s);
  let year = Number(
    new Intl.DateTimeFormat('en-US-u-ca-persian', { year: 'numeric' })
      .formatToParts(new Date())
      .find((x) => x.type === 'year').value,
  );
  let serial = 0;
  async function load(saved = false) {
    const token = ++serial;
    root.innerHTML = `<style>${style}</style><header><div><small>برنامه‌ریزی و بودجه‌بندی / اعتبارات هزینه‌ای</small>
    <h2>بودجه سالانه</h2></div><button id="back">بازگشت به برنامه‌ریزی</button></header>
    <nav><label for="year">سال مالی</label><input id="year" type="number" min="1300" max="1599" value="${year}">
    <button id="refresh">نمایش سال</button><button class="main" disabled id="add">＋ ردیف جدید</button></nav>
    <aside role="status">${saved ? 'ذخیره شد. ' : ''}در حال دریافت اطلاعات…</aside><div id="body"></div>`;
    $('#back').onclick = back;
    $('#refresh').onclick = () => {
      const y = $('#year').valueAsNumber;
      if (!Number.isInteger(y) || y < 1300 || y > 1599) {
        $('aside').textContent = 'سال شمسی معتبر وارد کنید.';
        return;
      }
      year = y;
      load();
    };
    try {
      const { items, totals } = await request('?year=' + year);
      if (token !== serial) return;
      $('aside').textContent = saved ? 'ردیف ذخیره شد.' : '';
      const risks = items.filter((i) => i.issues.length);
      $('#body').innerHTML =
        `<small>سال ${fmt(year)} · همه مبالغ به ریال · ${fmt(items.length)} ردیف</small>
      <div class="cards">${Object.entries({
        ...labels,
        balance: 'مانده پس از تعهدات',
        shortfall: 'جمع کسری ردیف‌ها',
      })
        .filter(([k]) => k !== 'prior')
        .map(
          ([k, l]) =>
            `<article class="${(k === 'shortfall' && BigInt(totals[k]) > 0n) || BigInt(totals[k]) < 0n ? 'warn' : ''}"><small>${l}</small><b>${fmt(totals[k])}</b></article>`,
        )
        .join('')}</div>
      <div id="editor"></div><nav><select aria-label="فیلتر ردیف‌ها"><option>همه ردیف‌ها</option><option>نیازمند بررسی (${fmt(risks.length)})</option></select>
      <input type="search" style="width:260px" placeholder="جست‌وجوی واحد، کد یا عنوان"></nav>
      <section class="scroll"></section><p>مانده برابر است با تخصیص منهای هزینه قطعی و تعهد پرداخت‌نشده. جمع کسری فقط ردیف‌های دارای مانده منفی را در بر می‌گیرد. رشد پیشنهاد بیش از ۳۰٪ نسبت به عملکرد سال قبل برای بررسی علامت می‌خورد. فیلترها فقط جدول را تغییر می‌دهند.</p>`;
      function render() {
        const q = $('[type=search]')
          .value.trim()
          .replace(/[۰-۹٠-٩]/g, (d) => d.charCodeAt(0) % 16);
        const rows = items
          .map((r, i) => {
            if (
              ($('select').selectedIndex && !r.issues.length) ||
              ![r.code, r.title, r.unit].some((v) => v.includes(q))
            )
              return '';
            return `<tr><td><strong>${esc(r.title)}</strong><small>${esc(r.unit)} · ${esc(r.code)}</small></td>
          <td class="${r.issues.length ? 'warn' : ''}">${r.issues.join('<br>') || 'بدون هشدار'}</td>
          <td><button data-index="${i}">ویرایش</button></td><td>${fmt(r.balance)}</td>
          ${Object.keys(labels)
            .map((k) => '<td>' + fmt(r[k]) + '</td>')
            .join('')}</tr>`;
          })
          .join('');
        $('section').innerHTML = rows
          ? `<table><thead><tr><th>عنوان و واحد</th><th>تحلیل ردیف</th><th>عملیات</th><th>مانده</th>${Object.values(
              labels,
            )
              .map((l) => '<th>' + l + '</th>')
              .join('')}</tr></thead><tbody>${rows}</tbody></table>`
          : '<p style="text-align:center">' +
            (items.length
              ? 'ردیفی با این فیلتر پیدا نشد.'
              : 'برای این سال هنوز ردیفی ثبت نشده است. با «ردیف جدید» شروع کنید.') +
            '</p>';
      }
      $('select').onchange = render;
      $('[type=search]').oninput = render;
      render();
      $('#add').disabled = false;
      $('#add').onclick = () => edit({});
      $('section').onclick = (e) => {
        if (e.target.dataset.index !== undefined && !$('form'))
          edit(items[e.target.dataset.index]);
      };
      function edit(r) {
        $('#refresh').disabled =
          $('#year').disabled =
          $('#add').disabled =
            true;
        const field = (k, l, num = false) =>
          `<label>${l}<input name="${k}" value="${esc(r[k] ?? '')}" ${k === 'prior' ? '' : 'required'} ${num ? 'inputmode="numeric"' : ''} ${r.rev && ['code', 'unit'].includes(k) ? 'readonly' : ''}></label>`;
        $('#editor').innerHTML =
          `<form><b>${r.rev ? 'ویرایش ردیف · نسخه ' + fmt(r.rev) : 'ردیف جدید'} · سال ${fmt(year)} · ریال</b>
        <div class="fields">${field('unit', 'واحد سازمانی')}${field('code', 'کد ردیف')}${field('title', 'عنوان هزینه')}
        ${Object.entries(labels)
          .map(([k, l]) =>
            field(k, l + (k === 'prior' ? ' (اختیاری)' : ''), true),
          )
          .join('')}</div>
        <label>شرح و توجیه پیشنهاد<textarea maxlength="800" name="note">${esc(r.note || '')}</textarea></label>
        <aside role="alert" class="warn"></aside><footer><button class="main">ذخیره ردیف</button><button type="button">انصراف</button></footer></form>`;
        const form = $('form');
        form.querySelector('input:not([readonly])').focus();
        $('footer [type=button]').onclick = () => {
          form.remove();
          $('#refresh').disabled =
            $('#year').disabled =
            $('#add').disabled =
              false;
        };
        form.onsubmit = async (e) => {
          e.preventDefault();
          const body = {
            ...Object.fromEntries(new FormData(form)),
            year,
            rev: r.rev || 0,
          };
          form.querySelectorAll('button').forEach((b) => (b.disabled = true));
          try {
            await request('', body);
            load(true);
          } catch (err) {
            $('[role=alert]').textContent = err.message;
            form
              .querySelectorAll('button')
              .forEach((b) => (b.disabled = false));
          }
        };
      }
    } catch (err) {
      if (token === serial)
        $('aside').textContent =
          (saved ? 'ذخیره انجام شد. ' : '') + err.message;
    }
  }
  load();
}
