// 실거래 데이터 읽기 + 계산. 데이터는 깃허브 Pages(매일 자동 갱신)에서 받는다.
(function (root) {
  const REMOTE = [
    'https://seongjunej.github.io/geupmae/geupmae/data/',
    'https://raw.githubusercontent.com/seongjunej/geupmae/main/geupmae/data/',
  ];
  // 내 PC에서 naver_listings.py serve 로 panel.html을 열면 옆 폴더 data/를 쓴다 (개발·확인용)
  const BASES = location.protocol.startsWith('http') ? ['../data/'] : REMOTE;

  const DAY = 86400000;
  const median = (a) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const ymd = (d) => d.toISOString().slice(0, 10);
  const daysAgo = (n) => ymd(new Date(Date.now() - n * DAY));
  const norm = (s) => String(s || '').replace(/[\s()·,.\-]|아파트|단지/g, '').toLowerCase();
  const pyeong = (ex) => Math.round(ex * (ex <= 60 ? 1.38 : ex <= 85 ? 1.335 : 1.27) / 3.3058);

  async function getJSON(path) {
    let err;
    for (const b of BASES) {
      try { const r = await fetch(b + path); if (r.ok) return await r.json(); err = new Error(b + path + ' → ' + r.status); }
      catch (e) { err = e; }
    }
    throw err;
  }

  let index;
  async function loadIndex() {
    if (!index) index = getJSON('index.json').then((j) => {
      const cxs = j.cx.map(([id, name, sgg, dong, built, n]) => {
        const [sido, city, gu] = j.sgg[sgg] || [];
        return { id, name, sgg, dong, built, n, sido, gu: [city, gu].filter(Boolean).join(' '), key: norm(name) };
      });
      return { built: j.built, months: j.months, sgg: j.sgg, cxs, byId: new Map(cxs.map((c) => [c.id, c])) };
    });
    return index;
  }

  const sggCache = new Map();
  function loadSgg(code) {
    if (!sggCache.has(code)) sggCache.set(code, getJSON('sgg/' + code + '.json').catch(() => ({ cx: {} })));
    return sggCache.get(code);
  }

  function toDeals(raw) {
    return (raw || []).map(([dt, a, f, p, direct]) => {
      const s = String(dt);
      return { date: '20' + s.slice(0, 2) + '-' + s.slice(2, 4) + '-' + s.slice(4, 6), area: a / 100, floor: f, price: p / 10000, direct: !!direct };
    }).sort((x, y) => y.date.localeCompare(x.date));
  }
  // 분양권·입주권 거래: [날짜, 전용×100, 층, 만원, 1분양권/2입주권, 직거래?]
  function toSilv(raw) {
    return (raw || []).map(([dt, a, f, p, k, direct]) => {
      const s = String(dt);
      return { date: '20' + s.slice(0, 2) + '-' + s.slice(2, 4) + '-' + s.slice(4, 6), area: a / 100, floor: f, price: p / 10000, direct: !!direct, kind: k === 2 ? '입주권' : '분양권' };
    });
  }
  async function deals(cx) {
    const c = (await loadSgg(cx.sgg)).cx[cx.id] || {};
    return toDeals(c.deals).concat(toSilv(c.silv)).sort((x, y) => y.date.localeCompare(x.date));
  }

  // 전용면적이 조금씩 다른 같은 평형(84.8, 84.97…)을 한 묶음으로
  function clusterAreas(areas) {
    const s = [...new Set(areas)].sort((a, b) => a - b);
    const groups = [];
    for (const a of s) { const g = groups[groups.length - 1]; if (g && a - g.min < 1.5) g.max = a; else groups.push({ min: a, max: a }); }
    return groups.map((g) => ({ ...g, ex: Math.floor(g.min), py: pyeong(g.min) }));
  }
  const inType = (t) => (d) => d.area >= t.min - 0.01 && d.area <= t.max + 0.01;

  // 최근 3개월 중개거래 중간값 (3건이 안 되면 6개월, 그래도 없으면 전체)
  function baseline(ds) {
    const b = ds.filter((d) => !d.direct);
    const pool = b.length ? b : ds;
    for (const days of [92, 183, 99999]) {
      const use = pool.filter((d) => d.date >= daysAgo(days));
      if (use.length >= 3 || days === 99999) return { ref: use.length ? median(use.map((d) => d.price)) : null, n: use.length, days };
    }
  }

  function monthly(ds) {
    const by = new Map();
    for (const d of ds) { const m = d.date.slice(0, 7); if (!by.has(m)) by.set(m, []); by.get(m).push(d.price); }
    return [...by.entries()].sort().map(([m, ps]) => ({ month: m, median: median(ps), n: ps.length }));
  }

  async function complexSummary(cx) {
    const ds = await deals(cx);
    return clusterAreas(ds.map((d) => d.area)).map((t) => {
      const td = ds.filter(inType(t));
      // 기준값은 매매 실거래로. 6개월 안에 매매가 없고 분양권·입주권 거래가 있으면(새 아파트) 그걸로
      let base = baseline(td.filter((d) => !d.kind));
      if (!base.ref || base.days > 183) {
        // 분양권은 건수가 적어서, 6개월 안에 1건이라도 있으면 쓴다
        const sd = td.filter((d) => d.kind && d.date >= daysAgo(183));
        if (sd.length) base = { ref: median(sd.map((d) => d.price)), n: sd.length, days: sd.some((d) => d.date < daysAgo(92)) ? 183 : 92, silv: true };
      }
      const m = monthly(td);
      return { ...t, deals: td, last: td[0] || null, base, monthly: m, first: m[0] || null };
    });
  }

  // 네이버 화면의 이름 후보 → 실거래 단지
  async function matchNames(names) {
    const idx = await loadIndex();
    for (const nm of names || []) {
      const k = norm(nm);
      if (k.length < 2) continue;
      const exact = idx.cxs.filter((c) => c.key === k);
      if (exact.length) return exact.sort((a, b) => b.n - a.n);
    }
    for (const nm of names || []) {
      const k = norm(nm);
      if (k.length < 4) continue;
      const part = idx.cxs.filter((c) => c.key.includes(k) || (c.key.length >= 4 && k.includes(c.key)));
      if (part.length && part.length <= 8) return part.sort((a, b) => b.n - a.n);
    }
    return [];
  }

  async function search(q, limit = 12) {
    const idx = await loadIndex();
    const k = norm(q);
    if (!k) return [];
    const hits = idx.cxs.filter((c) => c.key.includes(k));
    hits.sort((a, b) => (a.key === k ? -1 : 0) - (b.key === k ? -1 : 0) || (a.key.startsWith(k) ? -1 : 0) - (b.key.startsWith(k) ? -1 : 0) || b.n - a.n);
    return hits.slice(0, limit);
  }

  // 근처 단지: 같은 동 → 같은 구, 비슷한 전용면적(±4㎡), 연식 가까운 순
  async function nearby(cx, ex, limit = 8) {
    const idx = await loadIndex();
    const data = await loadSgg(cx.sgg);
    const rows = [];
    for (const c of idx.cxs) {
      if (c.sgg !== cx.sgg || c.id === cx.id) continue;
      const raw = data.cx[c.id] || {};
      let ds = toDeals(raw.deals).filter((d) => Math.abs(d.area - ex) <= 4);
      if (ds.length < 2) ds = ds.concat(toSilv(raw.silv).filter((d) => Math.abs(d.area - ex) <= 4)); // 새 아파트는 분양권 거래로
      if (ds.length < 2) continue;
      const base = baseline(ds);
      if (!base.ref) continue;
      rows.push({ cx: c, ref: base.ref, n: base.n, days: base.days, last: ds[0], sameDong: c.dong === cx.dong, ageGap: Math.abs((c.built || 0) - (cx.built || 0)) });
    }
    // 연식 차이 10년 넘는 곳·거래 적은 작은 단지는 뒤로, 그다음 같은 동, 거래 많은 순
    rows.sort((a, b) => (a.ageGap > 10) - (b.ageGap > 10) || (a.cx.n < 10) - (b.cx.n < 10) || (b.sameDong - a.sameDong) || b.n - a.n);
    return rows.slice(0, limit);
  }

  // 첫 화면: 서울에서 가격대 [lo, hi]억 최근 거래
  async function band(lo, hi, days = 92) {
    const idx = await loadIndex();
    const codes = Object.keys(idx.sgg).filter((k) => idx.sgg[k][0] === '서울특별시');
    const files = await Promise.all(codes.map((c) => loadSgg(c).then((d) => [c, d])));
    const cut = daysAgo(days);
    const byGu = new Map(), byType = new Map();
    let total = 0;
    for (const [code, d] of files) {
      for (const [id, v] of Object.entries(d.cx || {})) {
        const cx = idx.byId.get(id);
        if (!cx) continue;
        const ds = toDeals(v.deals).filter((x) => x.date >= cut && x.price >= lo && x.price <= hi && !x.direct);
        if (!ds.length) continue;
        total += ds.length;
        byGu.set(cx.gu, (byGu.get(cx.gu) || 0) + ds.length);
        for (const t of clusterAreas(ds.map((x) => x.area))) {
          const td = ds.filter(inType(t));
          const k = id + ':' + t.ex;
          byType.set(k, { cx, ex: t.ex, py: t.py, n: td.length, median: median(td.map((x) => x.price)), last: td[0] });
        }
      }
    }
    return {
      total, days,
      gus: [...byGu.entries()].sort((a, b) => b[1] - a[1]),
      top: [...byType.values()].sort((a, b) => b.n - a.n || b.last.date.localeCompare(a.last.date)),
    };
  }

  root.GmData = { norm, loadIndex, complexSummary, matchNames, search, nearby, band, pyeong, median, baseline, inType, clusterAreas };
})(typeof self !== 'undefined' ? self : this);
