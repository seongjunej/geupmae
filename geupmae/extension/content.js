// 네이버 부동산 탭 안에서 돈다. 네이버에 따로 요청을 보내지 않고, 사용자가 보고 있는 화면만 읽는다.
//  · 주소·제목이 바뀌면 → 지금 보는 단지 이름
//  · 매물 상세가 열리면(또는 매물 카드를 누르면) → 그 글자에서 가격·평형·층
(function () {
  const P = self.GmParse;
  const send = (data) => { try { chrome.runtime.sendMessage({ from: 'naver', data }); } catch { /* 확장이 새로 고쳐짐 */ } };

  // 단지 이름 후보: 제목 + 화면 위쪽 큰 글씨
  function nameCandidates() {
    const out = P.titleNames(document.title);
    for (const el of document.querySelectorAll('h1, h2, h3, [class*="title" i], [class*="name" i]')) {
      const r = el.getBoundingClientRect();
      if (r.top > 400 || r.width === 0) continue;
      const s = (el.textContent || '').trim();
      if (s.length >= 2 && s.length <= 30 && !out.includes(s)) out.push(s);
      if (out.length > 12) break;
    }
    return P.cleanNames(out);
  }

  // 화면에 보이는 덩어리 중 "매매 ○억"과 면적이 함께 있는 가장 작은 것 = 열려 있는 매물 상세
  // 새 네이버는 목록 카드에 면적이 없고, 누르면 열리는 상세에만 '62A㎡ (전용39.95A) | 6/34층'이 있다.
  function scanArticle(start) {
    // 누른 곳에서 위로 올라가며 먼저 찾아본다 (옛 네이버는 카드에 면적이 같이 있음)
    for (let el = start, i = 0; el && i < 10; i++, el = el.parentElement) {
      const text = el.innerText || '';
      if (text.length > 800) break;
      const card = P.parseCard(text);
      if (card && card.ex) return { card, text };
    }
    const dongHint = (document.title.match(/(\d+)\s*동/) || [])[1];
    let best = null;
    for (const el of document.querySelectorAll('div, section, article, li, dl')) {
      if (el.childElementCount > 40) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight) continue;
      const text = el.innerText || '';
      if (text.length > 500 || !text.includes('매매')) continue;
      const card = P.parseCard(text);
      if (!card || !card.ex) continue;
      const score = text.length - (dongHint && card.dong === dongHint + '동' ? 1000 : 0);
      if (!best || score < best.score) best = { card, text, score };
    }
    return best;
  }

  let lastKey = '', lastArt = '';
  function check(start) {
    const info = P.urlInfo(location.href);
    const names = nameCandidates();
    const key = location.href + '|' + document.title + '|' + names.slice(0, 3).join(',');
    if (key !== lastKey || start) {
      lastKey = key;
      send({ page: { url: location.href, title: document.title, complexNo: info.complexNo, articleNo: info.articleNo, names } });
      const found = scanArticle(start);
      if (found) {
        const ak = JSON.stringify([found.card.price, found.card.ex, found.card.floorText, found.card.dong, info.articleNo]);
        if (ak !== lastArt) {
          lastArt = ak;
          send({ article: { ...found.card, text: found.text.slice(0, 300), url: location.href, articleNo: info.articleNo, names, at: Date.now() } });
        }
      }
    }
  }

  document.addEventListener('click', (e) => { const t = e.target; setTimeout(() => check(t), 700); setTimeout(() => check(null), 1800); }, true);
  check(null);
  setInterval(() => check(null), 1500); // 네이버는 페이지를 새로 안 띄우고 화면만 바꾼다
})();
