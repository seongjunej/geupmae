// 내가 네이버에서 열어 본 매물을 내 크롬(storage.local)에 쌓는다. 다른 곳으로는 안 보낸다.
// 같은 매물: 네이버 매물번호가 있으면 그걸로, 없으면 단지이름·면적·동·층으로 알아본다.
// 같은 매물을 다시 보면 마지막 본 날을 고치고, 가격이 바뀌었으면 가격 기록에 더한다.
(function (root) {
  const KEY = 'seen';
  const MAX = 3000;
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }; // 한국 날짜 기준
  const nkey = (s) => String(s || '').replace(/[\s()·,.\-]|아파트|단지/g, '').toLowerCase();

  const area = {
    async get() {
      if (root.chrome && chrome.storage && chrome.storage.local) return (await chrome.storage.local.get(KEY))[KEY] || [];
      try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; }
    },
    async set(v) {
      if (root.chrome && chrome.storage && chrome.storage.local) return chrome.storage.local.set({ [KEY]: v });
      localStorage.setItem(KEY, JSON.stringify(v));
    },
  };

  function listingKey(a) {
    if (a.articleNo) return 'no:' + a.articleNo;
    return [nkey((a.names || [])[0]), Math.round(a.ex || 0), a.dong || '', a.floorText || ''].join('|');
  }

  // 한 번에 하나씩 (여러 번 빨리 눌러도 기록이 엉키지 않게)
  let chain = Promise.resolve();
  function record(a) {
    chain = chain.then(async () => {
      if (!a || !a.price || !a.ex) return;
      const list = await area.get();
      const key = listingKey(a);
      const d = today();
      let it = list.find((x) => x.key === key);
      if (!it) {
        it = { key, first: d, prices: [{ d, p: a.price }] };
        list.push(it);
      } else if (it.prices[it.prices.length - 1].p !== a.price) {
        it.prices.push({ d, p: a.price });
      }
      Object.assign(it, {
        last: d, at: Date.now(), names: a.names || [], price: a.price, ex: a.ex, sup: a.sup ?? null,
        floor: a.floor ?? null, floors: a.floors ?? null, floorText: a.floorText || '', dong: a.dong || '',
        memo: memoOf(a.text, a.names), url: a.url || '', articleNo: a.articleNo || null,
      });
      list.sort((x, y) => (y.at || 0) - (x.at || 0));
      await area.set(list.slice(0, MAX));
    }).catch(() => {});
    return chain;
  }

  // 상세 글자에서 가격·면적 줄을 빼고 남은 짧은 설명 한 줄
  function memoOf(text, names) {
    const nm = nkey((names || [])[0]);
    const lines = String(text || '').split('\n').map((s) => s.trim()).filter(Boolean)
      .filter((s) => !/^매매|㎡|m²|만원\/|^\d+동$/.test(s) && !(nm && nkey(s).startsWith(nm)));
    return (lines.find((s) => s.length >= 4 && s.length <= 80) || '').replace(/^["“]|["”]$/g, '');
  }

  async function remove(key) { await area.set((await area.get()).filter((x) => x.key !== key)); }
  async function clear() { await area.set([]); }

  root.GmSeen = { record, all: area.get, remove, clear, listingKey };
})(typeof self !== 'undefined' ? self : this);
