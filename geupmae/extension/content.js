// 네이버 부동산 탭 안에서 돈다. 네이버에 따로 요청을 보내지 않고, 사용자가 보고 있는 화면만 읽는다.
//  · 주소·제목이 바뀌면 → 지금 보는 단지 정보
//  · 매물 카드를 클릭하면 → 그 카드 글자에서 가격·평형·층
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
    return out;
  }

  let lastKey = '';
  function checkPage() {
    const info = P.urlInfo(location.href);
    const names = nameCandidates();
    const key = location.href + '|' + names.slice(0, 3).join(',');
    if (key === lastKey) return;
    lastKey = key;
    send({ page: { url: location.href, title: document.title, complexNo: info.complexNo, articleNo: info.articleNo, names } });
  }

  // 클릭한 곳에서 위로 올라가며 "매매 …억"과 면적이 함께 있는 가장 작은 덩어리를 매물 카드로 본다
  document.addEventListener('click', (e) => {
    let el = e.target;
    for (let i = 0; el && i < 10; i++, el = el.parentElement) {
      const text = el.innerText || '';
      if (text.length > 800) break;
      const card = P.parseCard(text);
      if (card && card.ex) {
        send({ article: { ...card, text: text.slice(0, 300), url: location.href, names: nameCandidates(), at: Date.now() } });
        setTimeout(checkPage, 600);
        return;
      }
    }
    setTimeout(checkPage, 600);
  }, true);

  checkPage();
  setInterval(checkPage, 1500); // 네이버는 페이지를 새로 안 띄우고 화면만 바꾼다
})();
