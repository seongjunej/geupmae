// 옆 패널. 왼쪽 네이버 탭에서 보는 단지·클릭한 매물을 받아 실거래 기준 정보를 보여준다.
(async () => {
  const D = self.GmData;
  const $ = (s) => document.querySelector(s);
  const out = $('#out');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eok = (x) => {
    if (x == null || isNaN(x)) return '-';
    const e = Math.floor(x + 1e-9), r = Math.round((x - e) * 10000);
    if (!e) return r.toLocaleString() + '만';
    return r ? `${e}억 ${r.toLocaleString()}` : `${e}억`;
  };
  const pct = (x) => (x > 0 ? '+' : '') + (x * 100).toFixed(1) + '%';
  const md = (d) => d ? +d.slice(5, 7) + '.' + +d.slice(8, 10) : '';
  const ym = (m) => m.slice(2, 4) + '.' + Number(m.slice(4, 6));
  const cls = (x) => (x < -0.005 ? 'down' : x > 0.005 ? 'up' : '');
  const period = (days) => (days > 200 ? '전체 기간' : days > 100 ? '6개월' : '3개월');
  const typeLabel = (t) => `${t.py}평 (전용 ${t.ex}㎡)`;

  const IS_EXT = !!(self.chrome && chrome.storage && chrome.storage.session);
  const store = {
    async get(k) { if (IS_EXT) return (await chrome.storage.local.get(k))[k]; try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    async set(k, v) { if (IS_EXT) return chrome.storage.local.set({ [k]: v }); localStorage.setItem(k, JSON.stringify(v)); },
  };

  // ───────── 상태 ─────────
  let naver = null;       // { page, article } — 네이버 탭에서 온 것
  let manual = null;      // 검색·목록으로 고른 단지 { cx, fromKey: 그때 보던 네이버 화면 }
  let selType = null;     // 고른 평형(전용 ex)
  let renderSeq = 0;

  let IDX;
  try { IDX = await D.loadIndex(); }
  catch (e) {
    out.innerHTML = `<div class="empty">실거래 데이터를 못 받았어요.<br><span class="sub">${esc(e.message)}<br>깃허브 Pages가 켜져 있는지 확인해 주세요.</span></div>`;
    return;
  }
  $('#foot').textContent = `실거래가: 국토부 (${IDX.built} 기준, ${ym(IDX.months[0])}~${ym(IDX.months[IDX.months.length - 1])}). 신고 기한(30일) 때문에 최근 한 달은 덜 잡혀요.`;

  // ───────── 네이버 탭 연결 ─────────
  async function activeTabId() {
    const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return t && t.id;
  }
  // 지금 보는 네이버 화면을 가리키는 값: 단지 번호가 주소에 없으면(새 네이버 지도) 읽은 이름으로
  const pageKey = (p) => (p ? p.complexNo || 'name:' + D.norm((p.names || [])[0] || '') : '');
  const stateKey = (n) => JSON.stringify([pageKey(n?.page), (n?.page?.names || []).slice(0, 3), n?.article?.at || 0]);
  async function pullNaver() {
    if (!IS_EXT) return;
    const id = await activeTabId();
    const k = 'tab:' + id;
    const prev = naver;
    naver = id ? (await chrome.storage.session.get(k))[k] || null : null;
    if (stateKey(prev) === stateKey(naver)) return;
    // 네이버에서 다른 단지로 넘어가면 검색으로 고른 단지는 내려놓는다
    if (manual && pageKey(naver?.page) !== manual.fromKey) manual = null;
    if (naver?.article?.at !== prev?.article?.at || pageKey(naver?.page) !== pageKey(prev?.page)) selType = null;
    render();
  }
  if (IS_EXT) {
    chrome.storage.session.onChanged.addListener(pullNaver);
    chrome.storage.local.onChanged.addListener((ch) => { if (ch.seen) render(); });
    chrome.tabs.onActivated.addListener(pullNaver);
    chrome.tabs.onUpdated.addListener((id, info) => { if (info.status === 'complete') pullNaver(); });
  } else {
    // 개발 확인용: 콘솔에서 __naver({page:{names:['은마']}, article:{price:31, ex:76.79, floor:9, floors:14, at:1}})
    self.__naver = async (s) => { naver = s; manual = null; selType = null; if (s.article) await GmSeen.record(s.article); render(); };
  }

  // 네이버 화면 → 실거래 단지 (헷갈리면 고르게 하고, 고른 것은 기억)
  async function resolveComplex() {
    if (manual) return { cx: manual.cx };
    const p = naver?.page, a = naver?.article;
    if (!p && !a) return null;
    const pk = pageKey(p);
    if (pk && pk !== 'name:') {
      const saved = await store.get('map:' + pk);
      if (saved && IDX.byId.has(saved)) return { cx: IDX.byId.get(saved) };
    }
    // 지금 화면 이름을 먼저 보고, 없으면 클릭한 매물에서 읽은 이름
    const names = [...(p?.names || []), ...(a?.names || [])];
    const hits = await D.matchNames(names);
    if (hits.length === 1) return { cx: hits[0] };
    if (hits.length > 1) return { choose: hits, names };
    return { none: names };
  }

  // 클릭한 매물이 지금 단지 것인지 (다른 단지 매물을 누른 뒤 넘어온 경우 빼기)
  async function articleFor(cx) {
    const a = naver?.article;
    if (manual || !a || Date.now() - a.at > 30 * 60000) return null;
    if (!a.names || !a.names.length) return a;
    const hits = await D.matchNames(a.names);
    return !hits.length || hits.some((c) => c.id === cx.id) ? a : null;
  }

  function srcLine() {
    const s = $('#src');
    if (!IS_EXT) { s.textContent = '미리보기 모드'; return; }
    s.textContent = naver?.page ? '네이버 화면을 따라가는 중' : '네이버 부동산 탭을 열면 자동으로 따라가요';
  }

  // ───────── 내가 본 매물 (seen.js가 쌓은 것) ─────────
  const cxOfName = new Map();
  function cxIdForNames(names) {
    const k = D.norm((names || [])[0] || '');
    if (!k) return Promise.resolve(null);
    if (!cxOfName.has(k)) cxOfName.set(k, (async () => {
      const saved = await store.get('map:name:' + k);
      if (saved && IDX.byId.has(saved)) return saved;
      const hits = await D.matchNames(names);
      return hits.length === 1 ? hits[0].id : null;
    })());
    return cxOfName.get(k);
  }
  async function seenFor(cx) {
    const out = [];
    for (const it of await GmSeen.all()) if ((await cxIdForNames(it.names)) === cx.id) out.push(it);
    return out;
  }
  const inT = (t) => (it) => it.ex >= t.min - 1 && it.ex <= t.max + 1;

  function seenHTML(t, items, types, curKey) {
    const mine = items.filter(inT(t)).sort((a, b) => a.price - b.price);
    const others = types.filter((x) => x !== t).map((x) => [x, items.filter(inT(x)).length]).filter(([, n]) => n);
    if (!mine.length && !others.length) return '';
    const ps = mine.map((it) => it.price);
    const rows = mine.map((it) => {
      const ch = it.price - it.prices[0].p;
      const v = t.base.ref ? it.price / t.base.ref - 1 : null;
      return `<tr class="${it.key === curKey ? 'sel' : ''}"><td>${esc(it.dong)} ${esc(it.floorText)}${it.memo ? `<br><span class="sub">${esc(it.memo.slice(0, 40))}</span>` : ''}</td>
        <td>${eok(it.price)}${Math.abs(ch) > 1e-9 ? `<br><span class="${cls(ch)}">${ch < 0 ? '▼' : '▲'} ${eok(Math.abs(ch))}</span>` : ''}</td>
        <td class="${v == null ? '' : cls(v)}">${v == null ? '-' : pct(v)}</td>
        <td>${md(it.first)}${it.last !== it.first ? `<br><span class="sub">~${md(it.last)}</span>` : ''}</td>
        <td><button class="x" data-del="${esc(it.key)}" title="이 매물 지우기">×</button></td></tr>`;
    }).join('');
    return `<section><h3>내가 본 매물 · ${typeLabel(t)} ${mine.length}개</h3>
      ${mine.length ? `<div class="sub" style="margin-bottom:4px">최저 ${eok(ps[0])} · 중간 ${eok(D.median(ps))}${t.base.ref ? ` · 실거래 중간값 ${eok(t.base.ref)}` : ''}</div>
      <table><tr><th>동·층</th><th>호가</th><th>실거래 대비</th><th>본 날</th><th></th></tr>${rows}</table>
      <div class="sub">▼▲는 처음 봤을 때보다 호가가 내리거나 오른 것. 네이버에서 매물을 열 때마다 자동으로 쌓여요.</div>` : '<div class="sub">이 평형은 아직 본 매물이 없어요.</div>'}
      ${others.length ? `<div class="tabs" style="margin-top:6px">${others.map(([x, n]) => `<button data-ex="${x.ex}">${x.py}평 ${n}개</button>`).join('')}</div>` : ''}</section>`;
  }
  function bindSeen() {
    out.querySelectorAll('[data-del]').forEach((b) => b.onclick = async (e) => { e.stopPropagation(); await GmSeen.remove(b.dataset.del); if (!IS_EXT) render(); });
    out.querySelectorAll('.tabs button[data-ex]').forEach((b) => b.onclick = () => { selType = +b.dataset.ex; render(); });
  }

  async function recentSeenHTML() {
    const all = await GmSeen.all();
    if (!all.length) return '';
    const rows = [];
    for (const it of all.slice(0, 10)) {
      const id = await cxIdForNames(it.names);
      const cx = id && IDX.byId.get(id);
      let v = null, py = D.pyeong(it.ex);
      if (cx) { const t = pickType(await D.complexSummary(cx), it.ex); if (t) py = t.py; if (t && t.base.ref) v = it.price / t.base.ref - 1; }
      rows.push(`<tr class="${cx ? 'click' : ''}" ${cx ? `data-id="${esc(cx.id)}" data-ex="${it.ex}"` : ''}><td>${esc(cx ? cx.name : (it.names[0] || '?'))}<br><span class="sub">${esc(it.dong)} ${esc(it.floorText)} · ${py}평</span></td>
        <td>${eok(it.price)}</td><td class="${v == null ? '' : cls(v)}">${v == null ? '-' : pct(v)}</td><td>${md(it.last)}</td></tr>`);
    }
    return `<section><h3>최근 본 매물 <span class="sub">(전체 ${all.length}개 · <a href="#" id="csv">CSV로 받기</a> · <a href="#" id="clr">모두 지우기</a>)</span></h3>
      <table><tr><th>단지</th><th>호가</th><th>실거래 대비</th><th>본 날</th></tr>${rows.join('')}</table></section>`;
  }
  async function exportCSV() {
    const all = await GmSeen.all();
    const head = ['단지(네이버)', '전용㎡', '평', '동', '층', '호가(억)', '처음 본 호가(억)', '처음 본 날', '마지막 본 날', '메모', '주소'];
    const q = (x) => '"' + String(x ?? '').replace(/"/g, '""') + '"';
    const lines = [head.map(q).join(',')].concat(all.map((it) => [it.names[0], it.ex, D.pyeong(it.ex), it.dong, it.floorText, it.price, it.prices[0].p, it.first, it.last, it.memo, it.url].map(q).join(',')));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv' }));
    a.download = '급매레이더_본매물_' + new Date().toLocaleDateString('sv-SE') + '.csv';
    a.click();
  }

  // ───────── 그리기 ─────────
  async function render() {
    const seq = ++renderSeq;
    srcLine();
    const r = await resolveComplex();
    if (seq !== renderSeq) return;
    if (!r) return renderHome(seq);
    if (r.choose) return renderChoose(r.choose);
    if (r.none) return renderNone(r.none, seq);
    const art = await articleFor(r.cx);
    if (seq !== renderSeq) return;
    return renderComplex(r.cx, art, seq);
  }

  function renderChoose(hits) {
    out.innerHTML = `<section><h3>어느 단지인가요? (이름이 같은 단지가 여러 곳)</h3><div class="pick">${hits.slice(0, 12).map((c) =>
      `<button data-id="${esc(c.id)}"><b>${esc(c.name)}</b> <span class="sub">${esc(c.gu)} ${esc(c.dong)} · ${c.built || '?'}년 · 거래 ${c.n}건</span></button>`).join('')}</div></section>`;
    out.querySelectorAll('[data-id]').forEach((b) => b.onclick = async () => {
      const pk = pageKey(naver?.page);
      if (pk && pk !== 'name:') { await store.set('map:' + pk, b.dataset.id); cxOfName.clear(); }
      else manual = { cx: IDX.byId.get(b.dataset.id), fromKey: pk };
      render();
    });
  }

  async function renderNone(names, seq) {
    const home = await homeHTML();
    if (seq !== renderSeq) return;
    out.innerHTML = `<div class="card sub">네이버 화면에서 실거래 단지를 못 찾았어요${names.length ? ` (읽은 이름: ${esc(names.slice(0, 3).join(', '))})` : ''}. 위 검색창으로 찾아 주세요.</div>` + home;
    bindHome();
  }

  // ───────── 첫 화면: 목표 가격대 서울 거래 ─────────
  async function homeHTML() {
    const recent = await recentSeenHTML();
    const lo = (await store.get('band.lo')) ?? 13, hi = (await store.get('band.hi')) ?? 14;
    const b = await D.band(lo, hi);
    const maxGu = b.gus[0]?.[1] || 1;
    return recent + `<section>
      <h2>서울 ${eok(lo)}~${eok(hi)} 아파트 거래</h2>
      <div class="sub">최근 3개월 중개거래 ${b.total.toLocaleString()}건 (직거래 제외)</div>
      <div class="band" style="margin-top:8px"><input id="lo" type="number" step="0.5" value="${lo}"> ~ <input id="hi" type="number" step="0.5" value="${hi}"> 억 <button id="go" class="tabs-btn">바꾸기</button></div>
    </section>
    <section><h3>구별 거래 수</h3>${b.gus.slice(0, 12).map(([g, n]) =>
      `<div class="bar"><span class="lbl">${esc(g)}</span><span class="b" style="width:${Math.max(3, n / maxGu * 180)}px"></span><span class="v">${n}건</span></div>`).join('') || '<div class="sub">없어요</div>'}</section>
    <section><h3>이 가격대에서 많이 거래된 단지·평형</h3>
      <table><tr><th>단지</th><th>평형</th><th>건수</th><th>중간값</th><th>최근</th></tr>
      ${b.top.slice(0, 25).map((t) => `<tr class="click" data-id="${esc(t.cx.id)}" data-ex="${t.ex}"><td>${esc(t.cx.name)}<br><span class="sub">${esc(t.cx.gu)} ${esc(t.cx.dong)} · ${t.cx.built || '?'}년</span></td>
        <td>${t.py}평</td><td>${t.n}</td><td>${eok(t.median)}</td><td>${md(t.last.date)}</td></tr>`).join('')}</table></section>`;
  }
  function bindHome() {
    const go = $('#go');
    if (go) go.onclick = async () => { await store.set('band.lo', +$('#lo').value); await store.set('band.hi', +$('#hi').value); render(); };
    const csv = $('#csv'), clr = $('#clr');
    if (csv) csv.onclick = (e) => { e.preventDefault(); exportCSV(); };
    if (clr) clr.onclick = async (e) => { e.preventDefault(); if (confirm('기억한 매물을 모두 지울까요? 되돌릴 수 없어요.')) { await GmSeen.clear(); if (!IS_EXT) render(); } };
    out.querySelectorAll('tr[data-id]').forEach((tr) => tr.onclick = () => { manual = { cx: IDX.byId.get(tr.dataset.id), fromKey: pageKey(naver?.page) }; selType = +tr.dataset.ex; render(); });
  }
  async function renderHome(seq) {
    out.innerHTML = '<div class="empty">서울 거래를 모으는 중…</div>';
    const h = await homeHTML();
    if (seq !== renderSeq) return;
    out.innerHTML = h;
    bindHome();
  }

  // ───────── 단지 화면 (+ 클릭한 매물) ─────────
  function chart(t, mark) {
    const W = 320, H = 130, L = 34, R = 8, T = 8, B = 18;
    const ds = t.deals.filter((d) => !d.direct);
    if (ds.length < 2) return '<div class="sub">거래가 적어 그래프를 못 그려요.</div>';
    const ms = t.monthly.map((m) => m.month);
    const months = [...new Set([...ms, ...ds.map((d) => d.date.slice(0, 7))])].sort();
    const t0 = new Date(months[0] + '-01').getTime(), t1 = Math.max(Date.now(), new Date(ds[0].date).getTime());
    const ys = ds.map((d) => d.price).concat(mark ? [mark] : []);
    let y0 = Math.min(...ys), y1 = Math.max(...ys);
    const pad = Math.max(0.3, (y1 - y0) * 0.1); y0 -= pad; y1 += pad;
    const X = (ms) => L + (ms - t0) / (t1 - t0) * (W - L - R);
    const Y = (p) => T + (1 - (p - y0) / (y1 - y0)) * (H - T - B);
    const dots = ds.map((d) => `<circle cx="${X(new Date(d.date).getTime()).toFixed(1)}" cy="${Y(d.price).toFixed(1)}" r="2.4" fill="${d.kind ? 'var(--warn)' : 'var(--accent)'}" opacity="${d.kind ? '.8' : '.35'}"><title>${d.date} ${d.floor}층 ${eok(d.price)}${d.kind ? ' ' + d.kind : ''}</title></circle>`).join('');
    const line = t.monthly.map((m, i) => `${i ? 'L' : 'M'}${X(new Date(m.month + '-15').getTime()).toFixed(1)},${Y(m.median).toFixed(1)}`).join(' ');
    const ticks = [y0 + pad, (y0 + y1) / 2, y1 - pad].map((p) => `<text x="${L - 4}" y="${Y(p) + 3}" text-anchor="end">${p.toFixed(1)}</text><line x1="${L}" x2="${W - R}" y1="${Y(p)}" y2="${Y(p)}" stroke="var(--line)"/>`).join('');
    const xl = months.filter((_, i) => i % Math.ceil(months.length / 6) === 0).map((m) => `<text x="${X(new Date(m + '-01').getTime())}" y="${H - 4}">${ym(m)}</text>`).join('');
    const mk = mark ? `<line x1="${L}" x2="${W - R}" y1="${Y(mark)}" y2="${Y(mark)}" stroke="var(--up)" stroke-dasharray="4 3"/><text x="${W - R}" y="${Y(mark) - 3}" text-anchor="end" style="fill:var(--up)">이 매물 ${eok(mark)}</text>` : '';
    return `<svg class="chart" viewBox="0 0 ${W} ${H}">${ticks}${dots}<path d="${line}" fill="none" stroke="var(--accent)" stroke-width="2"/>${mk}${xl}</svg>
      <div class="sub">선: 월별 중간값 · 점: 개별 거래 (억)${ds.some((d) => d.kind) ? ' · <span class="warn">●</span> 분양권·입주권' : ''}</div>`;
  }

  // 같은 평형만 (전용 ±1.5㎡). 없으면 null — 다른 평형 가격과 비교하면 안 된다 (84㎡ 매물을 59㎡ 거래와 비교하는 오류)
  function pickType(types, ex) {
    if (ex == null) return null;
    return types.find((t) => ex >= t.min - 1.5 && ex <= t.max + 1.5) || null;
  }
  // 실거래가 아직 없는 평형(새 아파트 등)도 매물·본 매물이 있으면 표에 넣는다
  function withMissingTypes(types, exs) {
    const miss = exs.filter((ex) => ex && !pickType(types, ex));
    if (!miss.length) return types;
    const extra = D.clusterAreas(miss).map((g) => ({ ...g, deals: [], base: { ref: null, n: 0, days: 0 }, monthly: [], last: null, first: null, empty: true }));
    return types.concat(extra).sort((a, b) => a.min - b.min);
  }

  function articleCard(art, t, items) {
    const pts = [];
    let verdict = '', vc = '';
    if (t.base.ref) {
      const v = (art.price - t.base.ref) / t.base.ref;
      const what = t.base.silv ? '분양권·입주권 거래' : '실거래';
      verdict = Math.abs(v) < 0.02 ? `${what}와 비슷한 가격` : v < 0 ? `${what}보다 ${(-v * 100).toFixed(1)}% 싸요` : `${what}보다 ${(v * 100).toFixed(1)}% 비싸요`;
      vc = cls(v);
      pts.push(`최근 ${period(t.base.days)} 같은 평형 ${t.base.silv ? '분양권·입주권 ' : ''}중간값 <b>${eok(t.base.ref)}</b> (${t.base.n}건) 대비 <b class="${vc}">${pct(v)}</b>`);
      if (t.base.silv) pts.push('<span class="warn">새 아파트라 매매 실거래 대신 분양권·입주권 거래로 비교했어요.</span> 분양권 가격은 옵션·확장비·중도금 조건에 따라 매매가와 다를 수 있어요.');
    } else {
      verdict = `${typeLabel(t)}은 아직 실거래가 없어요`;
      pts.push('국토부 아파트 매매 실거래에 이 평형 거래가 없어요. 새 아파트는 입주 전 거래가 분양권·입주권으로 따로 잡혀서 여기 안 나와요.');
      pts.push('아래 <b>근처 단지 같은 평형 시세</b>와 <b>내가 본 매물</b>로 비교해 보세요.');
    }
    if (t.last) pts.push(`가장 최근 거래: ${eok(t.last.price)} · ${t.last.floor}층 · ${md(t.last.date)}${t.last.kind ? ` (${t.last.kind})` : ''}${t.last.direct ? ' (직거래)' : ''}`);
    const recent = t.deals.filter((d) => !d.direct).slice(0, 20);
    if (recent.length >= 4) {
      const below = recent.filter((d) => d.price <= art.price).length;
      pts.push(`최근 ${recent.length}건 중 이 값 이하로 거래된 건 <b>${below}건</b>`);
    }
    if (art.floor != null && art.floor <= 3) {
      const low = t.deals.filter((d) => d.floor <= 3 && !d.direct), hi = t.deals.filter((d) => d.floor > 3 && !d.direct);
      if (low.length >= 2 && hi.length >= 2) {
        const g = D.median(low.map((d) => d.price)) / D.median(hi.map((d) => d.price)) - 1;
        pts.push(`<span class="warn">저층 매물</span>이에요. 이 평형 저층 거래는 다른 층보다 ${(-g * 100).toFixed(1)}% ${g < 0 ? '싸게' : '비싸게'} 거래됐어요 (${low.length}건)`);
      } else pts.push('<span class="warn">저층 매물</span>이라 보통 다른 층보다 싸게 거래돼요');
    }
    const m = t.monthly;
    if (m.length >= 3) {
      const a = m[m.length - 1], b = m[Math.max(0, m.length - 4)];
      if (a.n >= 1 && b.n >= 1 && a.month !== b.month) pts.push(`흐름: ${ym(b.month)} ${eok(b.median)} → ${ym(a.month)} ${eok(a.median)} (<span class="${cls(a.median / b.median - 1)}">${pct(a.median / b.median - 1)}</span>)`);
    }
    const mine = (items || []).filter(inT(t)).sort((a, b) => a.price - b.price);
    const me = (items || []).find((it) => it.key === GmSeen.listingKey(art));
    if (me && me.prices.length > 1) {
      const f = me.prices[0];
      pts.push(`<b>호가 변동</b>: ${md(f.d)} ${eok(f.p)} → 지금 ${eok(art.price)} (<span class="${cls(art.price / f.p - 1)}">${pct(art.price / f.p - 1)}</span>)`);
    }
    const others = mine.filter((it) => !me || it.key !== me.key);
    if (others.length) {
      const cheaper = others.filter((it) => it.price < art.price).length;
      pts.push(cheaper ? `이 평형에서 내가 본 다른 매물 ${others.length}개 중 이보다 싼 게 <b>${cheaper}개</b> (가장 싼 것 ${eok(others[0].price)})`
                       : `이 평형에서 내가 본 매물 중 <b class="down">가장 싸요</b> (다른 ${others.length}개 최저 ${eok(others[0].price)})`);
    }
    return `<div class="card hl"><div class="sub">클릭한 매물 ${esc(art.dong || '')} ${art.floorText ? esc(art.floorText) : ''}</div>
      <div class="big">${eok(art.price)} <span class="sub">${typeLabel(t)}${art.ex && Math.abs(art.ex - t.ex) > 1 ? ` · 매물 전용 ${art.ex}㎡` : ''}</span></div>
      <div class="verdict ${vc}">${verdict}</div><ul class="pts">${pts.map((p) => `<li>${p}</li>`).join('')}</ul></div>`;
  }

  async function nearbyHTML(cx, t, price) {
    const rows = await D.nearby(cx, t.ex);
    if (!rows.length) return '<div class="sub">비교할 근처 단지 거래가 없어요.</div>';
    return `<table><tr><th>단지</th><th>연식</th><th>중간값</th>${price ? '<th>이 매물과</th>' : '<th>건수</th>'}</tr>${rows.map((r) =>
      `<tr class="click" data-id="${esc(r.cx.id)}" data-ex="${t.ex}"><td>${esc(r.cx.name)}<br><span class="sub">${esc(r.cx.dong)}${r.sameDong ? ' (같은 동)' : ''} · ${period(r.days)} ${r.n}건</span></td>
      <td>${r.cx.built || '?'}</td><td>${eok(r.ref)}</td>${price ? `<td class="${cls(r.ref / price - 1)}">${pct(r.ref / price - 1)}</td>` : `<td>${r.n}</td>`}</tr>`).join('')}</table>
      <div class="sub">같은 구·전용 ±4㎡. 연식 비슷하고 거래 많은 단지, 같은 동 순이에요. ${price ? '+는 그 단지가 이 매물보다 비싸다는 뜻이에요.' : ''}</div>`;
  }

  async function renderComplex(cx, art, seq) {
    out.innerHTML = '<div class="empty">실거래 불러오는 중…</div>';
    const [real, items] = await Promise.all([D.complexSummary(cx), seenFor(cx)]);
    if (seq !== renderSeq) return;
    const types = withMissingTypes(real, [art?.ex, ...items.map((it) => it.ex)]);
    if (!types.length) { out.innerHTML = `<section><h2>${esc(cx.name)}</h2><div class="empty">최근 실거래가 없어요.</div></section>`; return; }
    const at = art && art.ex ? pickType(types, art.ex) : null;
    let t = (selType != null && pickType(types, selType)) || at || types.slice().sort((a, b) => b.deals.length - a.deals.length)[0];
    const showArt = at && t === at;
    const head = `<section><h2>${esc(cx.name)}</h2><div class="sub">${esc(cx.gu)} ${esc(cx.dong)} · ${cx.built || '?'}년 준공${manual ? ' · <a href="#" id="back">네이버 화면으로 돌아가기</a>' : ''}</div></section>`;
    const table = `<section><h3>평형별 실거래</h3><table><tr><th>평형</th><th>최근 거래</th><th>최근 중간값</th><th>흐름</th></tr>${types.map((x) => {
      const fm = x.monthly[0], lm = x.monthly[x.monthly.length - 1];
      const ch = fm && lm && fm !== lm ? lm.median / fm.median - 1 : null;
      if (x.empty) return `<tr class="click ${x === t ? 'sel' : ''}" data-ex="${x.ex}"><td>${typeLabel(x)}</td><td colspan="3" class="sub">실거래 없음</td></tr>`;
      return `<tr class="click ${x === t ? 'sel' : ''}" data-ex="${x.ex}"><td>${typeLabel(x)}</td><td>${x.last ? eok(x.last.price) + '<br><span class="sub">' + md(x.last.date) + ' · ' + x.last.floor + '층' + (x.last.kind ? ' · ' + x.last.kind : '') + '</span>' : '-'}</td>
        <td>${x.base.ref ? eok(x.base.ref) + (x.base.days > 100 || x.base.silv ? `<br><span class="sub">${x.base.silv ? '분양권 ' : ''}${period(x.base.days)}</span>` : '') : '-'}</td><td class="${ch == null ? '' : cls(ch)}">${ch == null ? '-' : pct(ch)}</td></tr>`;
    }).join('')}</table><div class="sub">흐름 = 가장 오래된 달 중간값 → 가장 최근 달 중간값</div></section>`;
    const detail = `<section><h3>${typeLabel(t)} 가격 흐름</h3>${chart(t, showArt ? art.price : null)}</section>
      <section><h3>${typeLabel(t)} 최근 거래</h3><table><tr><th>날짜</th><th>층</th><th>가격</th></tr>${t.deals.length ? '' : '<tr><td colspan="3" class="sub">거래 없음</td></tr>'}${t.deals.slice(0, 10).map((d) =>
        `<tr><td>${d.date}${d.kind ? ` <span class="warn">${d.kind}</span>` : ''}</td><td>${d.floor}층</td><td>${eok(d.price)}${d.direct ? ' <span class="sub">직거래</span>' : ''}</td></tr>`).join('')}</table></section>
      <section><h3>근처 단지 같은 평형 시세</h3><div id="near" class="sub">불러오는 중…</div></section>`;
    out.innerHTML = head + (showArt ? articleCard(art, t, items) : (art && !at ? '<div class="card sub">클릭한 매물의 평형을 이 단지 실거래에서 못 찾았어요.</div>' : ''))
      + seenHTML(t, items, types, showArt ? GmSeen.listingKey(art) : null) + table + detail;
    bindSeen();
    const back = $('#back');
    if (back) back.onclick = (e) => { e.preventDefault(); manual = null; selType = null; render(); };
    out.querySelectorAll('tr[data-ex]:not([data-id])').forEach((tr) => tr.onclick = () => { selType = +tr.dataset.ex; render(); });
    const near = await nearbyHTML(cx, t, showArt ? art.price : null);
    if (seq !== renderSeq) return;
    $('#near').outerHTML = `<div id="near">${near}</div>`;
    $('#near').querySelectorAll('tr[data-id]').forEach((tr) => tr.onclick = () => { manual = { cx: IDX.byId.get(tr.dataset.id), fromKey: pageKey(naver?.page) }; selType = +tr.dataset.ex; render(); });
  }

  // ───────── 검색 ─────────
  const q = $('#q'), sugg = $('#sugg');
  q.addEventListener('input', async () => {
    const hits = await D.search(q.value);
    sugg.hidden = !hits.length;
    sugg.innerHTML = hits.map((c) => `<button data-id="${esc(c.id)}"><b>${esc(c.name)}</b> <span class="sub">${esc(c.gu)} ${esc(c.dong)} · ${c.built || '?'}년</span></button>`).join('');
    sugg.querySelectorAll('button').forEach((b) => b.onclick = async () => {
      const cx = IDX.byId.get(b.dataset.id);
      // 네이버 단지 화면을 보던 중이면 이 짝을 기억해 둔다
      const pk = pageKey(naver?.page);
      if (pk && pk !== 'name:') { await store.set('map:' + pk, cx.id); cxOfName.clear(); }
      manual = { cx, fromKey: pk };
      selType = null; q.value = ''; sugg.hidden = true; render();
    });
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.searchbox')) sugg.hidden = true; });
  $('#home').onclick = () => { manual = null; selType = null; naver = IS_EXT ? naver : null; if (IS_EXT) { naver = null; } render(); };

  if (IS_EXT) await pullNaver();
  render();
})();
