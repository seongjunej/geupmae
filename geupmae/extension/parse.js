// 네이버 부동산 화면 글자에서 단지·매물 정보를 뽑는다.
// 화면 구조(클래스 이름)는 자주 바뀌므로 글자 모양만 본다: "매매 23억 5,000", "112/84m²", "15/35층".
(function (root) {
  // '23억 5,000' → 23.5, '9,500' → 0.95 (억 단위)
  function parsePrice(s) {
    const m = String(s || '').replace(/\s/g, '').match(/^(?:(\d+)억)?([\d,]+)?$/);
    if (!m || (!m[1] && !m[2])) return null;
    return (+m[1] || 0) + (+(m[2] || '0').replace(/,/g, '')) / 10000;
  }

  // 매물 카드 한 장의 글자 → { price, sup, ex, floor, floors, dong, kind }
  function parseCard(text) {
    const t = String(text || '').replace(/ /g, ' ');
    // 같은 줄 안에서만: '매매 17억' 다음 줄의 '9,029만원/3.3㎡'를 붙여 읽지 않게
    const N = '(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?![\\d,]*[ \\t]*만)';
    const pm = t.match(new RegExp('매매[ \\t]*(\\d+[ \\t]*억(?:[ \\t]*' + N + ')?|' + N + ')'));
    const price = pm ? parsePrice(pm[1]) : null;
    if (!price || price < 0.1) return null;
    if (/매매[ \t]*[\d억, \t]+~/.test(t)) return null; // '16억 5,000 ~ 19억' 같은 묶음 카드는 매물 한 개가 아님
    let sup = null, ex = null;
    let am = t.match(/(\d+(?:\.\d+)?)[A-Z]?\s*\/\s*(\d+(?:\.\d+)?)\s*(?:m²|㎡|m2)/);
    if (am) { sup = +am[1]; ex = +am[2]; }
    // 새 네이버: '62A㎡ (전용39.95A)', '62Am² (전용39A)'
    if (!ex) { am = t.match(/(\d+(?:\.\d+)?)[A-Z]?\s*(?:m²|㎡|m2)\s*\(\s*전용\s*(\d+(?:\.\d+)?)/); if (am) { sup = +am[1]; ex = +am[2]; } }
    if (!ex) { am = t.match(/전용\s*(?:면적)?\s*(\d+(?:\.\d+)?)/); if (am) ex = +am[1]; }
    // 마지막 수단: 'N㎡' 하나 ('/3.3㎡' 같은 평당가 단위는 빼고)
    if (!ex) { am = t.match(/(?:^|[^\/\d.])(\d{2,3}(?:\.\d+)?)[A-Z]?\s*(?:m²|㎡|m2)/); if (am) ex = +am[1]; }
    const fm = t.match(/(\d+|저|중|고)\s*\/\s*(\d+)\s*층/);
    let floor = null, floors = null;
    if (fm) {
      floors = +fm[2];
      floor = /\d/.test(fm[1]) ? +fm[1] : { 저: 2, 중: Math.max(4, Math.round(floors / 2)), 고: Math.max(4, floors - 2) }[fm[1]];
    }
    const dm = t.match(/(\d{2,4})\s*동(?![가-힣])/);
    return { price, sup, ex, floor, floors, floorText: fm ? fm[0] : '', dong: dm ? dm[1] + '동' : '' };
  }

  // 페이지 제목에서 단지 이름 후보
  function titleNames(title) {
    const t = String(title || '');
    const parts = t.split(/\s*[-|:·]\s*/).map((s) => s.trim()).filter(Boolean);
    return cleanNames(parts.filter((p) => !/네이버|부동산|NAVER|매물|시세|실거래/.test(p)));
  }

  // '올림픽파크포레온 103동' → '올림픽파크포레온' 을 먼저, 원래 이름은 뒤에
  function cleanNames(list) {
    const out = [];
    for (const s of list) {
      const c = String(s).replace(/\s*\d+\s*동$/, '').replace(/\s*\(.*?\)\s*$/, '').trim();
      if (/^(매매|전세|월세)/.test(c)) continue;
      if (c && !out.includes(c)) out.push(c);
      if (s !== c && !out.includes(s)) out.push(s);
    }
    return out;
  }

  function urlInfo(href) {
    let u;
    try { u = new URL(href); } catch { return {}; }
    const cm = u.pathname.match(/\/complex(?:es)?(?:\/info)?\/(\d+)/);
    const am = u.pathname.match(/\/articles?(?:\/info)?\/(\d+)/);
    return {
      complexNo: cm ? cm[1] : (u.searchParams.get('complexNo') || null),
      articleNo: am ? am[1] : (u.searchParams.get('articleNo') || null),
    };
  }

  root.GmParse = { cleanNames, parsePrice, parseCard, titleNames, urlInfo };
})(typeof self !== 'undefined' ? self : this);
