// 툴바 아이콘을 누르면 옆 패널이 열린다.
// 네이버 탭(content.js)이 보낸 "지금 보는 화면" 정보를 탭별로 storage.session에 둔다 → panel.js가 읽음.
importScripts('seen.js');

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!sender.tab || !msg || msg.from !== 'naver') return;
  if (msg.data.article) self.GmSeen.record(msg.data.article); // 본 매물 기억 (패널이 닫혀 있어도)
  const key = 'tab:' + sender.tab.id;
  chrome.storage.session.get(key).then((o) => {
    const prev = o[key] || {};
    const next = { ...prev, ...msg.data, at: Date.now() };
    // 다른 단지로 넘어가면 이전에 클릭한 매물은 지운다
    if (msg.data.page && prev.page && msg.data.page.complexNo !== prev.page.complexNo && !msg.data.article) delete next.article;
    chrome.storage.session.set({ [key]: next });
  });
});

chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove('tab:' + tabId));
