(() => {
  const $ = s => document.querySelector(s);
  const en = document.documentElement.lang === 'en';
  const root = document.body.dataset.root;
  const language = $('.language');
  const syncAnchor = () => { language.hash = location.hash; };
  syncAnchor();
  window.addEventListener('hashchange', syncAnchor);
  const menu = $('#menu');
  function expand(open) {
    menu.setAttribute('aria-expanded', String(open));
    $('#nav').classList.toggle('open',open);
  }
  menu.onclick = () => expand(menu.getAttribute('aria-expanded') !== 'true');
  document.addEventListener('click', e => {
    if (!menu.contains(e.target)) expand(false);
  });
  $('#theme').onclick = () => {
    const el = document.documentElement;
    el.dataset.theme = el.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('sanmu-docs-theme',el.dataset.theme); } catch {}
  };
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    dialog.onclick = e => { if (e.target === dialog) dialog.close(); };
  }
  const finder = $('#finder'), input = $('#q'), hits = $('#hits');
  let rows;
  function results() {
    if (!rows) return;
    const words = input.value.trim().toLowerCase().split(/\s+/);
    const matches = rows.map(row => {
      const title = (row.name + ' ' + row.title).toLowerCase();
      const points = words.map(w => title.includes(w) ? 3 : row.text.toLowerCase().includes(w) ? 1 : 0);
      return {row,score:points.includes(0) ? 0 : points.reduce((a,b)=>a+b)};
    }).filter(x=>x.score).sort((a,b)=>b.score-a.score);
    hits.replaceChildren();
    for (const {row} of matches) {
      const link = document.createElement('a'), section = document.createElement('small');
      link.href = root + row.url;
      link.onclick = () => finder.close();
      section.textContent = row.name;
      link.append(section, row.title);
      hits.append(link);
    }
    if (!matches.length) hits.textContent = en ? 'No matches. Try DOI or PDF.' : '没有找到匹配的章节，试试 DOI 或 PDF。';
  }
  input.oninput = results;
  $('#search').onclick = async () => {
    finder.showModal();
    input.focus();
    input.select();
    if (!rows) {
      hits.textContent = en ? 'Loading…' : '正在加载…';
      try {
        const response = await fetch(root+'search.json');
        if (!response.ok) throw Error();
        rows = await response.json();
      } catch {
        hits.textContent = en ? 'Search unavailable. Try again later.' : '暂时无法加载搜索，请稍后重试。';
      }
    }
    results();
  };
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && menu.getAttribute('aria-expanded')==='true') {expand(false);menu.focus();}
    if (document.querySelector('dialog[open]') || e.isComposing || e.target.matches('input,textarea')) return;
    if (e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='k')) {
      e.preventDefault();$('#search').click();
    }
  });
  for (const block of document.querySelectorAll('article pre, article blockquote')) {
    const copy = document.createElement('button');
    const text = block.textContent.trim();
    const label = en ? 'Copy' : '复制';
    copy.className = 'copy';
    copy.textContent = label;
    copy.setAttribute('aria-live','polite');
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(text);
        copy.textContent = en ? 'Copied' : '已复制';
      } catch {
        const range = document.createRange();
        range.selectNodeContents(block.firstElementChild);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        copy.textContent = en ? 'Selected' : '已选中';
      }
      setTimeout(()=>copy.textContent=label,1700);
    };
    block.append(copy);
  }
  const viewer = $('#viewer');
  if (!viewer) return;
  for (const link of document.querySelectorAll('.steps a')) {
    link.onclick = e => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      $('.steps [aria-current]').removeAttribute('aria-current');
      link.setAttribute('aria-current','step');
      $('#screen').src = $('#zoom').href = link.href;
      $('#screen').alt = link.textContent.slice(2);
      if (matchMedia('(max-width:720px)').matches) $('#screen').scrollIntoView({block:'nearest'});
    };
  }
  for (const link of [$('#play'),$('#zoom')]) {
    link.onclick = e => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      viewer.querySelector('img').src = link.href;
      viewer.showModal();
    };
  }
  viewer.onclose = () => viewer.querySelector('img').removeAttribute('src');
})();
