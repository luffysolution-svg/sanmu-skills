import test from 'node:test';
import assert from 'node:assert/strict';
import { makePanel, initialize, flush, emptyState, paper } from './panel-harness.mjs';

const tools = (p) => p.posted.filter((msg) => msg.method === 'tools/call');
const answer = (p, sc = emptyState()) => p.reply(tools(p).at(-1), { structuredContent: sc });
const set = (p, id, value) => { p.document.getElementById(id).value = value; };
const click = async (p, id) => { p.document.getElementById(id).click(); await flush(); };

test('host bridge ignores other windows and request-shaped echoes, pins parent origin, clears RPC timers', async () => {
  const p = makePanel({ resizeObserver: false });
  const ready = p.ensureInitialized();
  const req = p.posted.at(-1);
  p.reply(req, {}, { source: {} });
  assert.equal(p.pendingRpc.size, 1);
  p.window.dispatchEvent({ type: 'message', source: p.window.parent, origin: 'https://host.test', data: req });
  assert.equal(p.pendingRpc.size, 1);
  p.reply(req, { hostContext: { theme: 'dark' } });
  await ready;
  assert.equal(p.document.documentElement.dataset.theme, 'dark');
  assert.equal(p.pendingRpc.size, 0);
  assert.equal(p.timers.size, 0);
  const request = p.sendRpcRequest('test');
  assert.equal(p.posted.at(-1).targetOrigin, 'https://host.test');
  p.reply(p.posted.at(-1), { ok: true }, { origin: 'https://untrusted.test' });
  assert.equal(p.pendingRpc.size, 1);
  p.reply(p.posted.at(-1), { ok: true });
  assert.equal((await request).ok, true);
  p.notify(emptyState(), {});
  assert.equal(p.state.panelData, null);
  p.notify(emptyState());
  assert.equal(p.state.panelData.activeRun, null);
});

test('initialization timeout can retry and tool calls serialize before and after handshake', async () => {
  const p = makePanel();
  const firstInit = p.ensureInitialized();
  const rejection = assert.rejects(firstInit, /请求超时/);
  [...p.timers.values()][0].fn();
  await rejection;
  assert.equal(p.pendingRpc.size, 0);
  await initialize(p);
  const a = p.callTool('search_papers', { query: 'a' });
  const b = p.callTool('manage_basket', { action: 'clear' });
  await flush();
  assert.equal(tools(p).length, 1);
  assert.equal(p.state.busy, true);
  answer(p);
  await a;
  await flush();
  assert.equal(tools(p).length, 2);
  assert.equal(p.state.busy, true);
  answer(p);
  await b;
  assert.equal(p.state.busy, false);
  assert.equal(p.pendingRpc.size, 0);
});

test('failed async UI action reports error without navigation or stuck loading, next action succeeds', async () => {
  const p = makePanel();
  await initialize(p);
  set(p, 'qSearch', 'photocatalytic hydrogen');
  await click(p, 'btnExecSearch');
  p.reply(tools(p).at(-1), { isError: true, structuredContent: { error: { message: 'source unavailable' } } });
  await flush();
  assert.match(p.document.getElementById('bannerText').textContent, /source unavailable/);
  assert.equal(p.state.activeTab, 'search');
  assert.equal(p.state.busy, false);
  assert.equal(p.document.getElementById('btnExecSearch').disabled, false);
  await click(p, 'btnExecSearch');
  answer(p);
  await flush();
  assert.equal(p.state.activeTab, 'results');
});

test('failed inline note save preserves the stored note and can retry the same edit', async () => {
  const p = makePanel();
  await initialize(p);
  const item = { ...paper('note-retry'), user_tags: ['original'], user_note: 'Stored note' };
  const data = { ...emptyState(), activeRun: { runId: 'notes', papers: [item] } };
  p.updatePanelData(data);
  const bar = p.document.querySelector('.inline-note-tags-bar');
  const note = bar.querySelector('.inline-note-input');
  note.value = 'Revised note';
  note.dispatchEvent({ type: 'change' });
  await flush();
  const failed = tools(p).at(-1);
  p.reply(failed, { isError: true, structuredContent: { error: { message: 'Disk full' } } });
  await flush();
  assert.equal(p.state.panelData.activeRun.papers[0].user_note, 'Stored note');
  assert.equal(note.value, 'Revised note');
  note.dispatchEvent({ type: 'change' });
  await flush();
  assert.equal(tools(p).length, 2);
  assert.equal(tools(p).at(-1).params.arguments.user_note, 'Revised note');
  answer(p, { ...data, activeRun: { runId: 'notes', papers: [{ ...item, user_note: 'Revised note' }] } });
  await flush();
  assert.equal(p.state.panelData.activeRun.papers[0].user_note, 'Revised note');
});

test('failed detail note save does not change the paper used by later actions', async () => {
  const p = makePanel();
  await initialize(p);
  const item = { ...paper('detail-note'), user_tags: ['original'], user_note: 'Stored note' };
  p.updatePanelData({ ...emptyState(), basket: [item] });
  p.inspectPaper(item);
  set(p, 'drwUserNoteInput', 'Unsaved edit');
  await click(p, 'drwSaveNoteTagsBtn');
  p.reply(tools(p).at(-1), { isError: true, structuredContent: { error: { message: 'Disk full' } } });
  await flush();
  assert.equal(item.user_note, 'Stored note');
  assert.equal(p.document.getElementById('drwUserNoteInput').value, 'Unsaved edit');
});

test('inline note revert while a save is pending is queued and persists the latest edit', async () => {
  const p = makePanel();
  await initialize(p);
  const item = { ...paper('note-revert'), user_note: 'Stored note' };
  const data = { ...emptyState(), activeRun: { runId: 'notes', papers: [item] } };
  p.updatePanelData(data);
  const note = p.document.querySelector('.inline-note-input');
  note.value = 'Temporary edit';
  note.dispatchEvent({ type: 'change' });
  await flush();
  note.value = 'Stored note';
  note.dispatchEvent({ type: 'change' });
  await flush();
  answer(p, { ...data, activeRun: { runId: 'notes', papers: [{ ...item, user_note: 'Temporary edit' }] } });
  await flush();
  assert.equal(tools(p).length, 2);
  assert.equal(tools(p).at(-1).params.arguments.user_note, 'Stored note');
  answer(p, { ...data, activeRun: { runId: 'notes', papers: [{ ...item, user_note: 'Stored note' }] } });
  await flush();
  assert.equal(p.document.querySelector('.inline-note-input').value, 'Stored note');
});

test('stable IDs and publisher URLs route to lookup with canonical identifiers', async () => {
  const p = makePanel();
  await initialize(p);
  const cases = [
    ['doi:10.1234/example', '10.1234/example'],
    ['https://doi.org/10.1038/s41586-021-03819-2', '10.1038/s41586-021-03819-2'],
    ['https://dx.doi.org/10.1234/example', '10.1234/example'],
    ['https://arxiv.org/pdf/2401.00001.pdf', 'arxiv:2401.00001'],
    ['2401.00001v2', 'arxiv:2401.00001v2'],
    ['https://pubmed.ncbi.nlm.nih.gov/39575807/', 'pmid:39575807'],
    ['39575807', 'pmid:39575807'],
    ['W123456', 'openalex:W123456'],
    ['https://openalex.org/W123456', 'openalex:W123456'],
    ['pmcid:PMC12710600', 'pmcid:PMC12710600']
  ];
  for (const [raw, id] of cases) {
    assert.equal(p.normalizeDirectId(raw), id);
    assert.equal(p.isDirectPaperIdentifier(raw), true);
    set(p, 'qSearch', raw);
    await click(p, 'btnExecSearch');
    assert.equal(tools(p).at(-1).params.name, 'lookup_paper');
    assert.equal(tools(p).at(-1).params.arguments.id, id);
    answer(p);
    await flush();
  }
  assert.equal(p.isDirectPaperIdentifier('doi:'), false);
  assert.equal(p.isDirectPaperIdentifier('single atom Ni'), false);
});

test('all forms reject out-of-range numbers before MCP; reversed years and IME Enter do not search', async () => {
  const p = makePanel();
  await initialize(p);
  for (const [queryId, buttonId, limitId, maxVal] of [
    ['qSearch', 'btnExecSearch', 'qSearchLimit', 20],
    ['qExtQuery', 'btnExecExtSearch', 'qExtLimit', 50],
    ['qAuthorName', 'btnExecAuthor', 'qAuthorLimit', 20],
    ['qEpmcQuery', 'btnExecEpmc', 'qEpmcLimit', 20]
  ]) {
    set(p, queryId, 'research topic');
    for (const invalid of ['0', '-1', String(maxVal + 1), '1.5', 'Infinity']) {
      set(p, limitId, invalid);
      await click(p, buttonId);
      assert.equal(tools(p).length, 0);
      assert.match(p.document.getElementById('bannerText').textContent, new RegExp(`1 至 ${maxVal}`));
    }
    set(p, limitId, '10');
  }
  set(p, 'qExtChannel', 'exa:auto');
  set(p, 'qExtQuery', 'research topic');
  set(p, 'qExtLimit', '21');
  await click(p, 'btnExecExtSearch');
  assert.equal(tools(p).length, 0);
  assert.match(p.document.getElementById('bannerText').textContent, /1 至 20/);
  set(p, 'qExtLimit', '10');
  set(p, 'qSearchYearFrom', '2026');
  set(p, 'qSearchYearTo', '2020');
  await click(p, 'btnExecSearch');
  assert.equal(tools(p).length, 0);
  set(p, 'qSearchYearFrom', '');
  set(p, 'qSearchYearTo', '');
  p.document.getElementById('qSearch').dispatchEvent({ type: 'keydown', key: 'Enter', isComposing: true });
  await flush();
  assert.equal(tools(p).length, 0);
});

test('Serper/Exa, author seed and EPMC forms send the supported route and canonical PMID', async () => {
  const p = makePanel();
  await initialize(p);
  set(p, 'qExtQuery', 'NiO hydrogen');
  set(p, 'qExtChannel', 'exa:auto');
  await click(p, 'btnExecExtSearch');
  assert.equal(tools(p).at(-1).params.name, 'search_exa');
  answer(p); await flush();
  set(p, 'qExtChannel', 'serper:patents');
  await click(p, 'btnExecExtSearch');
  assert.equal(tools(p).at(-1).params.arguments.type, 'patents');
  answer(p); await flush();
  set(p, 'qAuthorFromPaper', 'https://doi.org/10.1234/example');
  await click(p, 'btnExecAuthor');
  assert.equal(tools(p).at(-1).params.arguments.fromPaper, '10.1234/example');
  answer(p); await flush();
  assert.equal(p.document.getElementById('qEpmcFetch'), null);
  set(p, 'qEpmcQuery', '39575807');
  await click(p, 'btnExecEpmc');
  const args = tools(p).at(-1).params.arguments;
  assert.equal(args.id, 'pmid:39575807');
  assert.equal(args.query, undefined);
  assert.equal(args.fetchMode, 'none');
  answer(p); await flush();
});

test('inline drawers render for second and later papers in main and basket lists, and streamlined UI removes redundant export buttons', async () => {
  const p = makePanel();
  await initialize(p);
  const papers = [paper('first'), paper('second'), paper('third')];
  const sub = { runId: 'sub', papers: [paper('related')] };
  for (const item of papers) p.state.inlineSubRuns.set(item.paper_key, { bundle: sub, label: 'Related' });
  p.updatePanelData({ ...emptyState(), activeRun: { runId: 'main', papers }, basket: papers, recentRuns: [{ runId: 'main' }, { runId: 'sub' }] });
  for (const id of ['mainPapersList', 'basketListContainer']) {
    for (const key of ['first', 'second', 'third']) {
      assert.match(p.document.getElementById(id).innerHTML, new RegExp(`data-sub-parent="${key}"`));
    }
  }
  for (const removedId of ['btnExportMdCards', 'btnExportCitations', 'btnExportRunBundle', 'qEpmcFetch', 'btnSaveDefaultDir']) {
    assert.equal(p.document.getElementById(removedId), null);
  }
  assert.ok(p.document.getElementById('btnExportGraphSvg'));
  assert.ok(p.document.querySelector('[data-cite="ris"]'));
  assert.ok(p.document.getElementById('btnBatchSaveBasketToZotero'));
  p.inspectPaper(papers[0]);
  assert.equal(p.document.getElementById('drwExportSingleMd'), null);
  assert.equal(p.document.getElementById('drwEvStage'), null);
  assert.equal(p.document.getElementById('drwEvBasis'), null);
  assert.equal(p.document.getElementById('drwEvReason'), null);
  assert.ok(p.document.getElementById('drwFetchEpmcAll'));
  await click(p, 'drwFetchEpmcAll');
  assert.equal(tools(p).at(-1).params.name, 'search_epmc');
  assert.equal(tools(p).at(-1).params.arguments.fetchMode, 'suppl');
  answer(p); await flush();
});

test('source status, candidate affiliations, paper labels and SVG text escape external HTML', () => {
  const p = makePanel();
  const attack = '<img src=x onerror=alert(1)>';
  const item = { ...paper(), title: attack, index: attack };
  p.state.inlineSubRuns.set(item.paper_key, { label: attack, bundle: { runId: 'sub', run: { author_candidates: [{ name: attack, affiliations: [attack] }] } } });
  const card = p.renderPaperCardHtml(item);
  assert.ok(!card.includes(attack));
  assert.match(card, /&lt;img/);
  p.state.panelData = emptyState();
  p.renderActiveRun({ runId: 'test', run: { source_status: { x: { status: attack, error: attack } }, diff: { counts: { added: attack } } }, papers: [] });
  assert.ok(!p.document.getElementById('activeRunHeader').innerHTML.includes(attack));
  assert.ok(!p.document.getElementById('activeRunContent').innerHTML.includes(attack));
  p.renderRelationshipGraph({ graphData: { nodes: [{ id: 'x', title: attack, shortLabel: attack, paper: item }], edges: [] } });
  assert.ok(!p.document.getElementById('graphSvg').innerHTML.includes(attack));
});

test('unsafe external links and download URLs never reach the host or popup', async () => {
  const p = makePanel();
  await initialize(p);
  for (const url of ['javascript:alert(1)', 'data:text/html,<script>x</script>', 'file:///C:/secret', 'https://user:pass@example.org/x']) {
    await p.openExternalUrl(url);
    assert.equal(p.window.opened, undefined);
  }
  assert.equal(p.posted.filter((msg) => msg.method === 'ui/open-link').length, 0);
  await assert.rejects(p.callTool('resolve_oa_and_pdf', { action: 'download_pdf', pdfUrl: 'http://example.org/a.pdf' }), /HTTPS/);
  assert.equal(tools(p).length, 0);
  const download = p.callTool('resolve_oa_and_pdf', { action: 'download_pdf', pdfUrl: 'https://example.org/a.pdf', fallbackUrls: ['javascript:x', 'https://example.org/b.pdf'] });
  await flush();
  assert.deepEqual(Array.from(tools(p).at(-1).params.arguments.fallbackUrls), ['https://example.org/b.pdf']);
  answer(p); await download;
});

test('only plugin-created Zotero records expose undo; non-paper raw results expose no paper actions', async () => {
  const p = makePanel();
  const item = { ...paper(), zotero_match: { matched: true, itemKey: 'ABCDEFGH', createdByPlugin: false } };
  assert.ok(!p.renderPaperCardHtml(item).includes('zotero-undo-btn'));
  p.inspectPaper(item);
  assert.equal(p.document.getElementById('drwUndoZoteroItem'), null);
  await assert.rejects(p.executeUndoZoteroImport('ABCDEFGH', item.paper_key), /仅可撤销/);
  item.zotero_match.createdByPlugin = true;
  assert.match(p.renderPaperCardHtml(item), /zotero-undo-btn/);
  p.inspectPaper(item);
  assert.ok(p.document.getElementById('drwUndoZoteroItem'));
  const raw = p.renderRawResultCardHtml({ title: 'University', serper_type: 'maps', url: 'https://example.org' }, 0);
  assert.ok(!raw.includes('raw-basket-btn'));
  assert.ok(!raw.includes('raw-enrich-abs-btn'));
  assert.ok(!raw.includes('raw-zotero-save-btn'));
});

test('failed history navigation rolls back its index and successful back/forward preserves stack', async () => {
  const p = makePanel();
  await initialize(p);
  const data = { ...emptyState(), recentRuns: [{ runId: 'a' }, { runId: 'b' }], runNavHistory: [{ runId: 'a' }, { runId: 'b' }] };
  p.updatePanelData({ ...data, activeRun: { runId: 'a' } });
  p.updatePanelData({ ...data, activeRun: { runId: 'b' } });
  await click(p, 'btnNavBackRun');
  p.reply(tools(p).at(-1), { isError: true, content: [{ text: 'load failed' }] });
  await flush();
  assert.equal(p.state.navIndex, 1);
  assert.equal(p.state.navSwitching, false);
  await click(p, 'btnNavBackRun');
  answer(p, { ...data, activeRun: { runId: 'a' } });
  await flush();
  assert.equal(p.state.navIndex, 0);
  assert.deepEqual(Array.from(p.state.navStack), ['a', 'b']);
  await click(p, 'btnNavForwardRun');
  answer(p, { ...data, activeRun: { runId: 'b' } });
  await flush();
  assert.equal(p.state.navIndex, 1);
});

test('destructive actions require an explicit choice and send only one request for the selected target', async () => {
  const p = makePanel();
  await initialize(p);
  const item = { ...paper(), zotero_match: { matched: true, itemKey: 'ABCDEFGH', createdByPlugin: true } };
  const data = {
    ...emptyState(), basket: [item], recentRuns: [{ runId: 'first' }, { runId: 'second' }],
    doc2mdJobs: [{ jobId: 'doc', title: 'Example', status: 'completed' }]
  };
  const dialog = p.document.getElementById('confirmActionDialog');
  for (const [selector, name, args] of [
    ['#btnClearBasket', 'manage_basket', { action: 'clear' }],
    ['#btnDeleteSelectedRuns', 'manage_runs', { operation: 'delete', runId: 'first' }],
    ['.doc2md-del-job-btn', 'manage_doc2md', { action: 'delete', jobId: 'doc' }],
    ['#btnClearDoc2mdJobs', 'manage_doc2md', { action: 'clear_all' }],
    ['#drwUndoZoteroItem', 'manage_basket', { action: 'undo_zotero_save', zoteroItemKey: 'ABCDEFGH', paperKey: item.paper_key }]
  ]) {
    p.updatePanelData(data);
    if (selector === '#btnClearBasket') await click(p, 'basketManageToggle');
    if (selector === '#btnDeleteSelectedRuns') {
      await click(p, 'runsManageToggle');
      const box = p.document.querySelector('.run-select-chk');
      box.checked = true;
      box.dispatchEvent({ type: 'change' });
    }
    if (selector === '#drwUndoZoteroItem') p.inspectPaper(item);
    const trigger = p.document.querySelector(selector);
    const before = tools(p).length;
    trigger.click();
    await flush();
    assert.equal(dialog.open, true, selector);
    await click(p, 'confirmActionCancel');
    assert.equal(dialog.open, false, selector);
    assert.equal(tools(p).length, before, selector);
    trigger.click();
    trigger.click();
    await click(p, 'confirmActionAccept');
    await click(p, 'confirmActionAccept');
    assert.equal(tools(p).length, before + 1, selector);
    assert.equal(tools(p).at(-1).params.name, name);
    assert.deepEqual({ ...tools(p).at(-1).params.arguments }, args);
    answer(p, data);
    await flush();
  }
  await click(p, 'drwUndoZoteroItem');
  p.window.dispatchEvent({ type: 'keydown', key: 'Escape' });
  dialog.close(); // Native Escape closes the top dialog without setting a return value.
  await flush();
  assert.equal(p.document.getElementById('detailViewContainer').classList.contains('hidden'), false);
  assert.equal(tools(p).length, 5);
});

test('job polling defers while busy, recovers after failures and ignores superseded responses', async () => {
  const p = makePanel();
  await initialize(p);
  const jobs = status => ({ ...emptyState(), doc2mdJobs: [{ jobId: 'doc', title: 'Example', status }] });
  const warning = p.document.getElementById('doc2mdPollStatus');
  const tick = () => {
    const id = p.state.doc2mdPollTimer;
    const timer = p.timers.get(id);
    assert.ok(timer);
    p.timers.delete(id);
    timer.fn();
  };
  p.updatePanelData(jobs('running'));
  p.state.busy = true;
  tick();
  assert.equal(tools(p).length, 0);
  p.state.busy = false;
  tick();
  assert.equal(tools(p).at(-1).params.arguments.action, 'status');
  p.reply(tools(p).at(-1), { isError: true, content: [{ text: 'offline' }] });
  await flush();
  assert.match(warning.textContent, /自动重试/);
  assert.equal(p.timers.get(p.state.doc2mdPollTimer).ms, 5000);
  tick();
  p.reply(tools(p).at(-1), null, { error: { message: 'timeout' } });
  await flush();
  tick();
  answer(p, jobs('running'));
  await flush();
  assert.equal(warning.textContent, '');
  tick();
  const late = tools(p).at(-1);
  p.notify(jobs('completed'));
  p.reply(late, { structuredContent: jobs('running') });
  await flush();
  assert.equal(p.state.panelData.doc2mdJobs[0].status, 'completed');
  assert.equal(p.state.doc2mdPollTimer, null);
  assert.equal(p.timers.size, 0);
  p.notify(jobs('running'));
  tick();
  answer(p, jobs('failed'));
  await flush();
  assert.equal(p.state.panelData.doc2mdJobs[0].status, 'failed');
  assert.equal(p.timers.size, 0);
});

test('failed history deletion preserves selections for retry', async () => {
  const p = makePanel();
  await initialize(p);
  const data = { ...emptyState(), recentRuns: [{ runId: 'a' }, { runId: 'b' }] };
  p.updatePanelData(data);
  await click(p, 'runsManageToggle');
  for (const box of p.document.querySelectorAll('.run-select-chk')) {
    box.checked = true;
    box.dispatchEvent({ type: 'change' });
  }
  await click(p, 'btnDeleteSelectedRuns');
  assert.equal(tools(p).length, 0);
  await click(p, 'confirmActionAccept');
  assert.deepEqual([...tools(p).at(-1).params.arguments.runIds], ['a', 'b']);
  p.reply(tools(p).at(-1), { isError: true, content: [{ text: 'delete failed' }] });
  await flush();
  assert.deepEqual(Array.from(p.state.selectedRuns), ['a', 'b']);
  await click(p, 'runsManageToggle');
  await click(p, 'runsManageToggle');
  await click(p, 'btnClearAllRuns');
  assert.equal(tools(p).length, 1);
  await click(p, 'confirmActionAccept');
  assert.equal(tools(p).at(-1).params.arguments.operation, 'clear_all');
  p.reply(tools(p).at(-1), { isError: true, content: [{ text: 'clear failed' }] });
  await flush();
  assert.deepEqual(Array.from(p.state.panelData.recentRuns, run => run.runId), ['a', 'b']);
});

test('folder and run-file open failures are caught by UI actions', async () => {
  const p = makePanel();
  await initialize(p);
  p.updatePanelData({ ...emptyState(), activeRun: {
    runId: 'a', run: { exported_save_dir: 'C:/exports' },
    deliverableFiles: [{ path: 'report.md', size: 100 }],
    acquisition: { saved_dir: 'C:/pdf', saved_pdf_path: 'C:/pdf/paper.pdf' }
  }, recentRuns: [{ runId: 'a' }] });
  for (const element of [p.document.getElementById('btnOpenExportedRunDir'),
    p.document.querySelector('.run-file-btn'), p.document.getElementById('btnOpenAcqFolder')]) {
    assert.ok(element);
    element.click();
    await flush();
    assert.equal(tools(p).at(-1).params.name, 'read_run_file');
    p.reply(tools(p).at(-1), { isError: true, content: [{ text: 'open failed' }] });
    await flush();
    assert.match(p.document.getElementById('bannerText').textContent, /open failed/);
    assert.equal(p.state.busy, false);
  }
});

test('graph letterboxing, timeline years, hidden tab RAF, clearing maps and pointer cancel cleanup', () => {
  const p = makePanel();
  const svg = p.document.getElementById('graphSvg');
  svg.rect = { left: 0, top: 0, width: 360, height: 430 };
  const center = p.clientToGraphWorld(svg, 180, 215);
  assert.equal(center.x, 360);
  assert.equal(center.y, 215);
  assert.equal(p.clientToGraphWorld(svg, 180, 107.5).y, 0);
  const nodes = [{ year: 1960 }, { year: 2040 }, { year: 2020 }, { year: null }];
  p.computeTimelineTargets(nodes);
  assert.ok(nodes.every((n) => Number.isFinite(n.targetX) && n.targetX >= 60 && n.targetX <= 660));
  p.computeTimelineTargets([{ year: 2024 }, { year: '2024' }]);
  const data = { graphData: { nodes: [{ id: 'n', title: 'Node', shortLabel: 'Node', paper: paper() }], edges: [] } };
  p.renderRelationshipGraph(data);
  assert.equal(p.frames.size, 0);
  p.switchTab('graph');
  assert.equal(p.frames.size, 1);
  svg.onpointerdown({ button: 0, target: svg, clientX: 20, clientY: 20 });
  assert.equal(p.window.listeners.get('pointermove').size, 1);
  p.window.dispatchEvent({ type: 'pointercancel' });
  assert.equal(p.window.listeners.get('pointermove').size, 0);
  p.switchTab('search');
  assert.equal(p.frames.size, 0);
  p.renderRelationshipGraph(emptyState());
  assert.equal(p.graphSim.nodeById.size, 0);
  assert.equal(p.graphSim.nodeElMap.size, 0);
  assert.equal(p.graphSim.viewportEl, null);
});

test('pagehide releases observer, pointer handlers, frames and pending RPC', async () => {
  const p = makePanel();
  await initialize(p);
  const request = p.sendRpcRequest('pending');
  const rejected = assert.rejects(request, /面板已关闭/);
  p.window.dispatchEvent({ type: 'pagehide' });
  await rejected;
  assert.equal(p.observerDisconnected, true);
  assert.equal(p.pendingRpc.size, 0);
  assert.equal(p.timers.size, 0);
  assert.equal(p.frames.size, 0);
});

test('clipboard rejection shows an error instead of a false copied success', async () => {
  const p = makePanel({ clipboard: { writeText: async () => { throw new Error('denied'); } } });
  p.document.getElementById('citationPreviewBox').textContent = '[1] Test citation.';
  await click(p, 'btnCopyCitation');
  assert.match(p.document.getElementById('bannerText').textContent, /复制失败/);
  assert.ok(p.document.getElementById('bannerBox').classList.contains('error'));
});

test('graph keeps selection, keyboard access and year filters aligned across network and timeline', async () => {
  const p = makePanel();
  await initialize(p);
  const byId = id => p.document.getElementById(id);
  const nodes = [2020, 2022, 2022].map((year, i) => ({
    id: 'entry-' + i, year, role: i ? 'reference' : 'seed',
    title: 'Paper ' + i, shortLabel: 'Ref ' + i, paper: paper('entry-' + i)
  }));
  const edges = [{ source: nodes[0].id, target: nodes[1].id, type: 'cites' }];
  p.updatePanelData({ ...emptyState(), graphData: { nodes, edges } });
  p.switchTab('graph');
  assert.equal(p.graphSim.autoFit, true);
  byId('btnGraphZoomIn').click();
  assert.equal(p.graphSim.autoFit, false);
  byId('btnResetGraphZoom').click();
  assert.equal(p.graphSim.autoFit, true);
  const current = p.graphSim.nodeElMap.get('entry-0');
  assert.equal(current.getAttribute('tabindex'), '0');
  current.dispatchEvent({ type: 'keydown', key: 'ArrowRight' });
  const next = p.graphSim.nodeElMap.get('entry-1');
  assert.equal(next.focused, true);
  assert.equal(current.getAttribute('tabindex'), '-1');
  assert.equal(next.getAttribute('aria-pressed'), 'true');
  next.dispatchEvent({ type: 'keydown', key: ' ' });
  assert.equal(p.graphSim.nodeById.get('entry-1').pinned, true);
  byId('btnResetGraphZoom').click();
  assert.equal(p.graphSim.nodeById.get('entry-1').pinned, false);
  byId('graphFilterToggle').click();
  assert.equal(byId('graphFilterToggle').getAttribute('aria-expanded'), 'true');
  const cites = p.document.querySelector('.graph-edge-chk[value="cites"]');
  cites.checked = false;
  cites.dispatchEvent({ type: 'change' });
  assert.equal(p.graphSim.edges.length, 0);
  p.document.querySelector('[data-layout="timeline"]').click();
  p.document.querySelector('.timeline-year-col[data-year-key="2022"]').click();
  assert.equal(p.state.timelineYearFilter, '2022');
  assert.equal(p.document.querySelectorAll('.timeline-paper-row').length, 2);
  byId('btnClearTimelineFilter').click();
  assert.equal(p.document.querySelectorAll('.timeline-paper-row').length, 3);
  byId('btnToggleTimelineSort').click();
  assert.equal(p.document.querySelector('.timeline-paper-row').dataset.nodeId, 'entry-1');
  p.document.querySelector('.timeline-year-tick[data-year-key="2020"]').click();
  assert.equal(p.state.timelineYearFilter, '2020');
  assert.equal(p.state.graphSelectedNodeId, 'entry-0');
  p.updatePanelData({ ...emptyState(), graphData: { nodes: nodes.slice(1), edges: [] } });
  assert.equal(p.state.timelineYearFilter, null);
  assert.equal(p.document.querySelectorAll('.timeline-paper-row').length, 2);
});

test('graph docked tooltip prevents hover flicker, caches DOM key, and easyScholar / AI4Scholar modes work', async () => {
  const p = makePanel();
  await initialize(p);
  const p1 = { ...paper('p1'), title: 'First Paper Title', venue_rank: { is_top_tier: true, if: 29.1, badges: ['🏆 材料科学1区 TOP', 'IF 29.1'], summary: '中科院1区' } };
  const p2 = { ...paper('p2'), title: 'Second Paper With A Much Longer Title That Previously Wrapped Multiple Lines', venue_rank: { is_top_tier: false, if: 3.5, badges: ['📊 化学4区'] } };
  p.updatePanelData({
    ...emptyState(),
    configStatus: { ai4scholar_api_key: { configured: true, source: 'panel' }, easyscholar_secret_key: { configured: true, source: 'panel' } },
    activeRun: { runId: 'main', papers: [p1, p2] },
    graphData: {
      centerNodeId: 'doi:10.1234/p1',
      nodes: [
        { id: 'doi:10.1234/p1', paperKey: 'doi:10.1234/p1', title: p1.title, shortLabel: 'Lee (2025)', year: 2025, firstAuthor: 'Alice Lee', citationCount: 50, role: 'seed', paper: p1 },
        { id: 'doi:10.1234/p2', paperKey: 'doi:10.1234/p2', title: p2.title, shortLabel: 'Smith (2024)', year: 2024, firstAuthor: 'Bob Smith', citationCount: 10, role: 'citation', paper: p2 }
      ],
      edges: [{ source: 'doi:10.1234/p2', target: 'doi:10.1234/p1', type: 'cites', label: '施引' }]
    }
  });

  // Verify easyScholar badge rendering and top_tier / if_desc filtering & sorting via DOM controls
  assert.match(p.document.getElementById('mainPapersList').innerHTML, /材料科学1区 TOP/);
  p.document.querySelector('.filter-chip[data-flt="top_tier"]').click();
  assert.match(p.document.getElementById('mainPapersList').innerHTML, /First Paper Title/);
  assert.ok(!p.document.getElementById('mainPapersList').innerHTML.includes('Second Paper With A Much Longer Title'));
  p.document.querySelector('.filter-chip[data-flt="all"]').click();
  const sortSel = p.document.getElementById('selResultSort');
  sortSel.value = 'if_desc';
  sortSel.dispatchEvent({ type: 'change', target: sortSel });
  const listHtml = p.document.getElementById('mainPapersList').innerHTML;
  assert.ok(listHtml.indexOf('First Paper Title') < listHtml.indexOf('Second Paper With A Much Longer Title'));

  // Verify graph hover tooltip is docked outside #graphStageContainer and uses solid node-hit circle + debounce timer
  const stage = p.document.getElementById('graphStageContainer');
  const tooltip = p.document.getElementById('graphHoverTooltip');
  assert.equal(stage.querySelector('#graphHoverTooltip'), null);
  assert.match(p.document.getElementById('graphSvg').innerHTML, /class="node-hit"/);
  const firstKey = p.graphSim.lastTooltipKey;
  assert.ok(firstKey.includes('doi:10.1234/p1'));

  // Simulate pointerenter on node 2 -> pointerleave (grace timer active, no immediate snap back) -> pointerenter on node 1
  const n2El = p.graphSim.nodeElMap.get('doi:10.1234/p2');
  const n1El = p.graphSim.nodeElMap.get('doi:10.1234/p1');
  n2El.dispatchEvent({ type: 'pointerenter' });
  assert.equal(p.graphSim.hoveredNodeId, 'doi:10.1234/p2');
  n2El.dispatchEvent({ type: 'pointerleave' });
  assert.equal(p.graphSim.hoveredNodeId, 'doi:10.1234/p2'); // Still p2 during 70ms grace window!
  assert.ok(p.graphSim.hoverLeaveTimer !== null);
  n1El.dispatchEvent({ type: 'pointerenter' });
  assert.equal(p.graphSim.hoveredNodeId, 'doi:10.1234/p1');
  assert.equal(p.graphSim.hoverLeaveTimer, null);
  p.switchTab('search');
  assert.equal(p.timers.size, 0);

  // Verify AI4Scholar search & studio modes dispatch the right MCP tools
  set(p, 'qExtChannel', 'ai4s:patents');
  set(p, 'qExtQuery', 'single atom photocatalyst');
  set(p, 'qExtPatentCountry', 'CN,US');
  await click(p, 'btnExecExtSearch');
  assert.equal(tools(p).at(-1).params.name, 'search_ai4scholar');
  assert.equal(tools(p).at(-1).params.arguments.mode, 'patents');
  assert.equal(tools(p).at(-1).params.arguments.country, 'CN,US');
  answer(p); await flush();

  set(p, 'qStudioToolMode', 'draw:smart');
  set(p, 'qStudioPrompt', 'Single-atom Ni/NiOx photocatalytic H2 evolution schematic');
  await click(p, 'btnExecStudio');
  assert.equal(tools(p).at(-1).params.name, 'ai4scholar_draw_and_cite');
  assert.equal(tools(p).at(-1).params.arguments.mode, 'draw');
  assert.equal(tools(p).at(-1).params.arguments.drawAction, 'smart');
  answer(p); await flush();

  // Verify fallback source badge, gs_citations card, and google-scholar author works routing
  p.renderActiveRun({
    runId: 'gs-cite-run',
    run: {
      source_status: { 'semantic-scholar': { status: 'error', error: 'HTTP 429', fetched: 5, fallback_used: 'openalex' } },
      gs_citations: { citations: [{ title: 'MLA', snippet: 'Hei, X. Catalysts 2026.' }], links: [{ name: 'BibTeX', link: 'https://scholar.google.com/a.bib' }] },
      author_candidates: [{ provider: 'google-scholar', author_id: 'GS_AUTH_1', name: 'Bolong Huang', affiliations: ['HKPolyU'] }]
    },
    papers: []
  });
  assert.match(p.document.getElementById('activeRunHeader').innerHTML, /已由开放引文自动补齐 \(5条\)/);
  assert.match(p.document.getElementById('activeRunContent').innerHTML, /Google Scholar 标准引用格式/);
  p.document.querySelector('.fetch-author-works-btn').click();
  await flush();
  assert.equal(tools(p).at(-1).params.name, 'search_ai4scholar');
  assert.equal(tools(p).at(-1).params.arguments.mode, 'gs-author');
  assert.equal(tools(p).at(-1).params.arguments.id, 'GS_AUTH_1');
  answer(p); await flush();
});

test('v1.7.0 panel features: topic/author sort & topic filter, comprehensive recommendation sort, claim browser PDF, deep-read handoff, basket tag filter, and graph intelligence', async () => {
  const p = makePanel();
  await initialize(p);

  // Req 1: Topic search sort dropdown (#qTopicSort) & Comprehensive Recommendation Sort (#paperSortSelect / #selResultSort)
  set(p, 'qSearch', 'single atom Ni photocatalytic hydrogen');
  set(p, 'qTopicSort', 'cited');
  await click(p, 'btnExecSearch');
  assert.equal(tools(p).at(-1).params.name, 'search_papers');
  assert.equal(tools(p).at(-1).params.arguments.sort, 'cited');
  answer(p); await flush();

  const pOrdinary = {
    ...paper('ord'),
    index: 1,
    title: 'Ordinary Hit First In Raw List',
    year: 2019,
    citation_count: 3,
    venue_rank: { is_top_tier: false, if: 2.1, badges: ['📊 化学4区'] }
  };
  const pTopCore = {
    ...paper('top'),
    index: 4,
    title: 'Advanced Materials Core Single Atom Ni Paper',
    year: 2025,
    citation_count: 185,
    local_pdf_path: 'F:/个人知识库/00-收件箱-待整理/文献检索/2025-Advanced Materials Core.pdf',
    epmc_saved_dir: 'F:/个人知识库/00-收件箱-待整理/文献检索/2025-Advanced_EPMC/supplementary',
    epmc_suppl_files: ['F:/个人知识库/00-收件箱-待整理/文献检索/2025-Advanced_EPMC/supplementary/si.pdf'],
    user_tags: ['单原子Ni', '光催化析氢'],
    user_note: '含 XPS Ni 2p 分峰与 AQY 表',
    venue_rank: { is_top_tier: true, if: 27.4, cas_up: '材料科学1区', jcr: 'Q1', badges: ['🏆 材料科学1区 TOP', 'JCR Q1', 'IF 27.4'], summary: '中科院1区 TOP' }
  };
  assert.ok(p.computePaperRecommendScore(pTopCore) > p.computePaperRecommendScore(pOrdinary));

  // Req 2: Author topic filter (#qAuthorTopic) & sort (#qAuthorSort) + candidate works button carry-over
  set(p, 'qAuthorName', 'Zhi Yang');
  set(p, 'qAuthorTopic', 'photocatalytic');
  set(p, 'qAuthorSort', 'cited');
  await click(p, 'btnExecAuthor');
  assert.equal(tools(p).at(-1).params.name, 'search_author');
  assert.equal(tools(p).at(-1).params.arguments.topic, 'photocatalytic');
  assert.equal(tools(p).at(-1).params.arguments.sort, 'cited');
  answer(p, {
    ...emptyState(),
    activeRun: {
      runId: 'auth-cand-run',
      run: {
        query: { text: 'Zhi Yang', topic: 'photocatalytic', sort: 'cited' },
        author_candidates: [{ provider: 'openalex', author_id: 'A5047449616', name: 'Zhi Yang', affiliations: ['ZJU'] }]
      },
      papers: []
    }
  });
  await flush();
  p.document.querySelector('.fetch-author-works-btn').click();
  await flush();
  assert.equal(tools(p).at(-1).params.name, 'search_author');
  assert.equal(tools(p).at(-1).params.arguments.authorId, 'A5047449616');
  assert.equal(tools(p).at(-1).params.arguments.topic, 'photocatalytic');
  assert.equal(tools(p).at(-1).params.arguments.sort, 'cited');
  answer(p); await flush();

  // Populate main run & basket with pOrdinary and pTopCore
  const pBasket2 = {
    ...paper('b2'),
    title: 'DFT Machine Learning Benchmark Paper',
    user_tags: ['材料AI'],
    user_note: 'CGCNN 基准对比'
  };
  const richState = {
    ...emptyState(),
    activeRun: { runId: 'main-170', papers: [pOrdinary, pTopCore] },
    basket: [pTopCore, pBasket2],
    graphData: {
      centerNodeId: 'doi:10.1234/seed1',
      nodes: [
        { id: 'doi:10.1234/seed1', paperKey: 'doi:10.1234/seed1', title: 'Seed 1', shortLabel: 'Seed1 (2025)', year: 2025, firstAuthor: 'A', citationCount: 20, role: 'seed', paper: paper('seed1') },
        { id: 'doi:10.1234/seed2', paperKey: 'doi:10.1234/seed2', title: 'Seed 2', shortLabel: 'Seed2 (2024)', year: 2024, firstAuthor: 'B', citationCount: 30, role: 'seed', paper: paper('seed2') },
        { id: 'doi:10.1234/top', paperKey: 'doi:10.1234/top', title: pTopCore.title, shortLabel: 'Core (2025)', year: 2025, firstAuthor: 'C', citationCount: 185, role: 'reference', paper: pTopCore }
      ],
      edges: [
        { source: 'doi:10.1234/seed1', target: 'doi:10.1234/top', type: 'cites', label: '引用参考文献' },
        { source: 'doi:10.1234/seed2', target: 'doi:10.1234/top', type: 'cites', label: '引用参考文献' }
      ]
    }
  };
  p.updatePanelData(richState);

  // Check #selResultSort & 'recommended' sort
  const sortSelect = p.document.getElementById('selResultSort');
  assert.ok(sortSelect);
  sortSelect.value = 'recommended';
  sortSelect.dispatchEvent({ type: 'change', target: sortSelect });
  const mainHtml = p.document.getElementById('mainPapersList').innerHTML;
  assert.ok(mainHtml.indexOf('Advanced Materials Core Single Atom Ni Paper') < mainHtml.indexOf('Ordinary Hit First In Raw List'));

  // Req 3: Claim browser PDF button on card without local_pdf_path
  const claimBtn = p.document.querySelector('.claim-browser-pdf-btn');
  assert.ok(claimBtn);
  claimBtn.click();
  await flush();
  assert.equal(tools(p).at(-1).params.name, 'resolve_oa_and_pdf');
  assert.equal(tools(p).at(-1).params.arguments.action, 'claim_browser_pdf');
  answer(p, richState); await flush();

  // Req 4: Deep-read handoff button (.deep-read-handoff-btn) on card with local_pdf_path / epmc_suppl_files
  const handoffBtn = p.document.querySelector('.deep-read-handoff-btn');
  assert.ok(handoffBtn);
  const promptText = p.buildDeepReadHandoffPrompt(pTopCore);
  assert.match(promptText, /\/sanmu-paper-reader/);
  assert.match(promptText, /si_probe\.py/);
  assert.match(promptText, /extract_si_figures\.py/);
  assert.match(promptText, /2025-Advanced Materials Core\.pdf/);
  assert.match(promptText, /supplementary\/si\.pdf/);
  assert.match(promptText, /材料科学1区 TOP/);

  // Req 5: Basket tag filter capsules (#basketTagFilterBar) & inline note/tag editing
  const tagBar = p.document.getElementById('basketTagFilterBar');
  assert.ok(!tagBar.classList.contains('hidden'));
  assert.match(tagBar.innerHTML, /单原子Ni/);
  assert.match(tagBar.innerHTML, /材料AI/);
  const aiChip = tagBar.querySelector('.basket-tag-chip[data-tag="材料AI"]');
  assert.ok(aiChip);
  aiChip.click();
  assert.match(p.document.getElementById('basketListContainer').innerHTML, /DFT Machine Learning Benchmark Paper/);
  assert.ok(!p.document.getElementById('basketListContainer').innerHTML.includes('Advanced Materials Core Single Atom Ni Paper'));

  // Req 6: Graph intelligence (Bridge & Co-cited Hub halos + Top 5 intelligence panel)
  const coreNode = p.graphSim.nodeById.get('doi:10.1234/top');
  assert.ok(coreNode);
  assert.equal(coreNode.inDegree, 2);
  assert.equal(coreNode.isCoCitedHub, true);
  assert.equal(coreNode.isBridgeNode, true);
  assert.match(p.document.getElementById('graphSvg').innerHTML, /桥梁/);
  assert.match(p.document.getElementById('graphSvg').innerHTML, /共被引×2/);
  const intelPanel = p.document.getElementById('graphIntelligencePanel');
  assert.ok(!intelPanel.classList.contains('hidden'));
  assert.match(intelPanel.innerHTML, /桥梁与共被引文献（1）/);
  assert.match(intelPanel.innerHTML, /Advanced Materials Core Single Atom Ni Paper/);

  // v1.8.0: SciVerse channel in Mode 2 + paper card badges + detail view inline content & materials
  p.document.querySelector('[data-mode="serper"]').click();
  set(p, 'qExtChannel', 'sciverse:semantic-search');
  p.document.getElementById('qExtChannel').dispatchEvent({ type: 'change', target: p.document.getElementById('qExtChannel') });
  set(p, 'qExtQuery', 'How do single-atom Ni cocatalysts enhance H2 evolution?');
  set(p, 'qExtSciverseSemMode', 'quality');
  await click(p, 'btnExecExtSearch');
  assert.equal(tools(p).at(-1).params.name, 'search_sciverse');
  assert.equal(tools(p).at(-1).params.arguments.mode, 'semantic-search');
  assert.equal(tools(p).at(-1).params.arguments.semanticMode, 'quality');

  const svPaper = {
    ...paper('sv1'),
    title: 'SciVerse Fulltext and Schema Paper',
    year: 2025,
    fwci: 3.85,
    sciverse_doc_id: 'b'.repeat(64),
    sciverse_schema_id: '2501.00001v1-abcdef123456',
    sciverse_saved_dir: 'F:/个人知识库/00-收件箱-待整理/文献检索/2025-SciVerse_SciVerse',
    sciverse_excerpt_path: 'F:/个人知识库/00-收件箱-待整理/文献检索/2025-SciVerse_SciVerse/fulltext_excerpt.md',
    sciverse_figure_files: ['F:/个人知识库/00-收件箱-待整理/文献检索/2025-SciVerse_SciVerse/figures/01_fig1.jpg'],
    sciverse_chunks: [{ chunk_id: 'ck1', doc_id: 'b'.repeat(64), offset: 1500, page_no: 4, score: 0.92, chunk: 'EXAFS confirms Ni-N4 coordination.' }],
    sciverse_schema: { schema_id: '2501.00001v1-abcdef123456', research_problem: 'Slow H2 evolution kinetics', central_contribution: 'Single-atom Ni/NiOx cocatalyst', headline_result: 'AQY reaches 28.5%', has_code: true }
  };
  answer(p, {
    ...emptyState(),
    configStatus: { ...emptyState().configStatus, sciverse_api_key: { configured: true, source: 'panel' } },
    activeRun: { runId: 'sv-run-1', papers: [svPaper] }
  });
  await flush();
  const cardHtml = p.document.getElementById('mainPapersList').innerHTML;
  assert.match(cardHtml, /含SciVerse全文/);
  assert.match(cardHtml, /Paper Schema/);
  assert.match(cardHtml, /FWCI 3\.85/);
  assert.match(cardHtml, /原文片段×1/);

  // Open detail view and test inline SciVerse content fetch
  p.inspectPaper(svPaper);
  assert.match(p.document.getElementById('detailBody').innerHTML, /Slow H2 evolution kinetics/);
  assert.match(p.document.getElementById('detailBody').innerHTML, /EXAFS confirms Ni-N4 coordination/);
  await click(p, 'drwFetchSciverseContent');
  assert.equal(tools(p).at(-1).params.name, 'search_sciverse');
  assert.equal(tools(p).at(-1).params.arguments.mode, 'content');
  assert.equal(tools(p).at(-1).params.arguments.offset, 1200);
  answer(p, {
    ...emptyState(),
    exportedSaveDir: 'F:/个人知识库/00-收件箱-待整理/文献检索/2025-SciVerse_SciVerse',
    sciverseContent: {
      doc_id: 'b'.repeat(64),
      offset: 1200,
      limit: 6000,
      chars_returned: 512,
      next_offset: 1712,
      more: true,
      text: '## Fulltext Markdown Slice\nDetailed experimental procedure...',
      downloaded_figures: [{ index: 1, alt: 'Fig 1', saved_path: 'F:/个人知识库/fig1.jpg', bytes: 24576 }]
    }
  });
  await flush();
  assert.match(p.document.getElementById('drwInlineSciverseMount').innerHTML, /Fulltext Markdown Slice/);
  assert.match(p.document.getElementById('drwInlineSciverseMount').innerHTML, /打开原图 #1/);
  const svPrompt = p.buildDeepReadHandoffPrompt(svPaper);
  assert.match(svPrompt, /SciVerse 原文 Markdown 切片/);
  assert.match(svPrompt, /01_fig1\.jpg/);

  // 8. v1.9.0 Document Parsing (sanmu-doc2md) workbench, paper card jump, Zotero picker & folder selection
  const docPaper = {
    ...paper('doc2md-1'),
    title: 'Single Atom Ni Photocatalysis',
    year: 2025,
    authors: [{ name: 'Alice Lee' }],
    local_pdf_path: 'F:\\个人知识库\\00-收件箱-待整理\\2025-Ni.pdf',
    epmc_suppl_files: ['F:\\个人知识库\\00-收件箱-待整理\\2025-Ni-SI.pdf']
  };
  p.prefillDoc2mdFromPaper(docPaper);
  assert.equal(p.state.activeTab, 'doc2md');
  assert.equal(p.document.getElementById('doc2mdMainFileInput').value, 'F:\\个人知识库\\00-收件箱-待整理\\2025-Ni.pdf');
  assert.equal(p.document.getElementById('doc2mdSiFileInput').value, 'F:\\个人知识库\\00-收件箱-待整理\\2025-Ni-SI.pdf');
  assert.match(p.document.getElementById('doc2mdOutputPreviewText').textContent, /Lee - 2025 - Single Atom Ni Photocatalysis/);

  // Pick custom save directory via system dialog
  await click(p, 'btnPickDoc2mdSaveDir');
  assert.equal(tools(p).at(-1).params.name, 'pick_system_path');
  assert.equal(tools(p).at(-1).params.arguments.mode, 'folder');
  p.reply(tools(p).at(-1), {
    structuredContent: {
      canceled: false,
      mode: 'folder',
      path: 'F:\\个人知识库\\01-科研基石\\光催化'
    }
  });
  await flush();
  assert.equal(p.document.getElementById('doc2mdSaveDirInput').value, 'F:\\个人知识库\\01-科研基石\\光催化');

  // Execute doc2md job
  await click(p, 'btnExecDoc2md');
  const docCall = tools(p).at(-1);
  assert.equal(docCall.params.name, 'run_doc2md');
  assert.equal(docCall.params.arguments.mode, 'research');
  assert.equal(docCall.params.arguments.pdfPath, 'F:\\个人知识库\\00-收件箱-待整理\\2025-Ni.pdf');
  assert.equal(docCall.params.arguments.siPdfPath, 'F:\\个人知识库\\00-收件箱-待整理\\2025-Ni-SI.pdf');
  assert.equal(docCall.params.arguments.saveDir, 'F:\\个人知识库\\01-科研基石\\光催化');
  p.reply(docCall, {
    structuredContent: {
      ...emptyState(),
      doc2mdJobs: [
        {
          jobId: 'doc2md-research-1',
          mode: 'research',
          ocrEngine: 'local_fast',
          title: 'Single Atom Ni Photocatalysis',
          status: 'completed',
          phaseLabel: '✅ 解析完成',
          outDir: 'F:\\个人知识库\\01-科研基石\\光催化\\Lee - 2025 - Single Atom Ni Photocatalysis',
          siOutDir: 'F:\\个人知识库\\01-科研基石\\光催化\\Lee - 2025 - Single Atom Ni Photocatalysis - SI',
          stats: {
            markdownCount: 2,
            totalImageCount: 6,
            formulaCount: 15,
            mathPassed: true,
            warnings: [],
            primaryMarkdownPath: 'F:\\个人知识库\\01-科研基石\\光催化\\Lee - 2025 - Single Atom Ni Photocatalysis\\Lee - 2025 - Single Atom Ni Photocatalysis.md'
          }
        }
      ]
    }
  });
  await flush();
  assert.equal(p.document.getElementById('tabCountDoc2md').textContent, '1');
  assert.match(p.document.getElementById('doc2mdJobsListContainer').innerHTML, /KaTeX浏览器渲染预览/);

  // 9. v1.9.2 API Configuration UI: official portal links, paste cleaning, default password masking & optional plaintext preview toggle
  const expectedPortals = [
    ['cfgSciverseKey', 'https://sciverse.space'],
    ['cfgAi4scholarKey', 'https://ai4scholar.net'],
    ['cfgEasyscholarKey', 'https://www.easyscholar.cc'],
    ['cfgSerperKey', 'https://serper.dev/api-key'],
    ['cfgExaKey', 'https://dashboard.exa.ai/api-keys'],
    ['cfgS2Key', 'https://www.semanticscholar.org/product/api#api-key-form'],
    ['cfgOpenalexKey', 'https://openalex.org/settings/api'],
    ['cfgMineruToken', 'https://mineru.net/apiManage/token']
  ];
  const getLinkBtns = p.document.querySelectorAll('.api-get-link-btn');
  assert.equal(getLinkBtns.length, 9);
  for (const [inputId, portalUrl] of expectedPortals) {
    const inp = p.document.getElementById(inputId);
    assert.ok(inp);
    assert.equal(inp.getAttribute('type'), 'password');
    const visBtn = p.document.querySelector(`.api-vis-btn[data-target="${inputId}"]`);
    assert.ok(visBtn);
    assert.equal(visBtn.textContent, '预览');
    assert.ok(getLinkBtns.some((b) => b.dataset.url === portalUrl));
  }

  // Clicking the field <label for="cfgSciverseKey"> focuses the input and NEVER triggers ui/open-link
  const postedCountBeforeLabelClick = p.posted.length;
  const sciverseLabel = p.document.querySelector('#configPanel label[for="cfgSciverseKey"]');
  assert.ok(sciverseLabel);
  assert.equal(sciverseLabel.querySelector('.api-get-link-btn'), null);
  sciverseLabel.click();
  await flush();
  assert.equal(p.posted.length, postedCountBeforeLabelClick);
  assert.equal(p.document.getElementById('cfgSciverseKey').focused, true);

  // Clicking an API portal link opens the external URL via ui/open-link
  const sciverseLinkBtn = getLinkBtns.find((b) => b.dataset.url === 'https://sciverse.space');
  sciverseLinkBtn.click();
  await flush();
  const openLinkReq = p.posted.at(-1);
  assert.equal(openLinkReq.method, 'ui/open-link');
  assert.equal(openLinkReq.params.url, 'https://sciverse.space/');
  p.reply(openLinkReq, {});
  await flush();

  // Pasting into a secret input strips Bearer prefix/quotes/whitespace while staying masked (type="password")
  const svInput = p.document.getElementById('cfgSciverseKey');
  svInput.dispatchEvent({
    type: 'paste',
    clipboardData: { getData: () => '  "Bearer sci_paste_test_123456" \n' }
  });
  assert.equal(svInput.value, 'sci_paste_test_123456');
  assert.equal(svInput.getAttribute('type'), 'password');

  // Clicking preview button toggles to plaintext (type="text") and back to masked (type="password")
  const svVisBtn = p.document.querySelector('.api-vis-btn[data-target="cfgSciverseKey"]');
  svVisBtn.click();
  assert.equal(svInput.getAttribute('type'), 'text');
  assert.equal(svVisBtn.textContent, '隐藏');
  assert.equal(svVisBtn.classList.contains('active'), true);

  svVisBtn.click();
  assert.equal(svInput.getAttribute('type'), 'password');
  assert.equal(svVisBtn.textContent, '预览');
  assert.equal(svVisBtn.classList.contains('active'), false);

  // Saving config resets any previewed input back to default masked state and updates masked placeholder
  svVisBtn.click();
  assert.equal(svInput.getAttribute('type'), 'text');
  await click(p, 'btnSaveConfig');
  assert.equal(svInput.getAttribute('type'), 'password');
  assert.equal(svVisBtn.textContent, '预览');
  const saveCall = tools(p).at(-1);
  assert.equal(saveCall.params.name, 'save_config');
  assert.equal(saveCall.params.arguments.sciverseApiKey, 'sci_paste_test_123456');
  answer(p, {
    ...emptyState(),
    configStatus: {
      sciverse_api_key: { configured: true, source: 'panel', masked: 'sci••••••56', portalUrl: 'https://sciverse.space' }
    }
  });
  await flush();
  assert.match(svInput.placeholder, /sci••••••56/);

  // 10. v1.9.3 Issue 1a: Switching from Paper A (with local PDF) to Paper B (without local PDF) clears doc2mdMainFileInput and blocks starting
  const paperWithPdf = {
    ...paper('paper-a'),
    title: 'Paper A With Local PDF',
    identifiers: { doi: ['10.1234/a'] },
    local_pdf_path: 'F:\\个人知识库\\A.pdf'
  };
  const paperWithoutPdf = {
    ...paper('paper-b'),
    title: 'Paper B Without Local PDF',
    identifiers: { doi: ['10.1234/b'] },
    local_pdf_path: null
  };
  p.prefillDoc2mdFromPaper(paperWithPdf);
  assert.equal(p.document.getElementById('doc2mdMainFileInput').value, 'F:\\个人知识库\\A.pdf');
  assert.equal(p.state.doc2mdBoundPaperKey, 'paper-a');

  p.prefillDoc2mdFromPaper(paperWithoutPdf);
  assert.equal(p.document.getElementById('doc2mdMainFileInput').value, '');
  assert.equal(p.state.doc2mdBoundPaperKey, 'paper-b');
  assert.equal(p.state.doc2mdBoundMeta.doi, '10.1234/b');

  const toolCallsBeforeBlockedStart = tools(p).length;
  await click(p, 'btnExecDoc2md');
  assert.equal(tools(p).length, toolCallsBeforeBlockedStart);
  assert.match(p.document.getElementById('bannerText').textContent, /请选择|浏览选文件/);

  // 11. v1.9.3 Issue 8: Background doc2md status polling and paper list re-renders preserve uncommitted note drafts and input focus without triggering save
  p.updatePanelData({
    ...emptyState(),
    activeRun: {
      runId: 'draft-preserve-run',
      run: { command: 'search', status: 'success', query: { text: 'draft' } },
      papers: [{ ...paper('draft-p1'), user_note: 'Committed note' }]
    },
    doc2mdJobs: [
      {
        jobId: 'doc2md-running-1',
        mode: 'research',
        ocrEngine: 'mineru',
        title: 'Running OCR Job',
        status: 'running',
        phaseLabel: '☁ MinerU OCR 识别中 (2/10 页)'
      }
    ]
  });
  await flush();

  const noteInputBefore = p.document.querySelector('#mainPapersList .inline-note-input[data-paper-key="draft-p1"]');
  assert.ok(noteInputBefore);
  assert.equal(noteInputBefore.value, 'Committed note');
  noteInputBefore.focus();
  noteInputBefore.value = 'Uncommitted draft in progress...';
  noteInputBefore.dispatchEvent({ type: 'input', bubbles: true });

  const toolCallsBeforePoll = tools(p).length;
  // Trigger the 2.5s doc2md polling timer while the job is still running
  const pollTimerEntry = [...p.timers.values()].find((t) => t.ms === 2500);
  assert.ok(pollTimerEntry);
  const pollPromise = pollTimerEntry.fn();
  await flush();
  const statusReq = p.posted.at(-1);
  assert.equal(statusReq.params.name, 'manage_doc2md');
  assert.equal(statusReq.params.arguments.action, 'status');
  p.reply(statusReq, {
    structuredContent: {
      ...emptyState(),
      activeRun: {
        runId: 'draft-preserve-run',
        run: { command: 'search', status: 'success', query: { text: 'draft' } },
        papers: [{ ...paper('draft-p1'), user_note: 'Committed note' }]
      },
      doc2mdJobs: [
        {
          jobId: 'doc2md-running-1',
          mode: 'research',
          ocrEngine: 'mineru',
          title: 'Running OCR Job',
          status: 'running',
          phaseLabel: '☁ MinerU OCR 识别中 (6/10 页)'
        }
      ]
    }
  });
  await pollPromise;
  await flush();

  // Running poll only refreshed the job queue, keeping the exact same input node, draft value, and focus
  const noteInputAfterPoll = p.document.querySelector('#mainPapersList .inline-note-input[data-paper-key="draft-p1"]');
  assert.equal(noteInputAfterPoll, noteInputBefore);
  assert.equal(noteInputAfterPoll.value, 'Uncommitted draft in progress...');
  assert.equal(noteInputAfterPoll.focused, true);

  // Even when a full updatePanelData re-renders the paper list, uncommitted draft and focus are preserved and no save call is fired
  const callsBeforeFullRefresh = tools(p).length;
  p.updatePanelData({
    ...emptyState(),
    activeRun: {
      runId: 'draft-preserve-run',
      run: { command: 'search', status: 'success', query: { text: 'draft' } },
      papers: [{ ...paper('draft-p1'), user_note: 'Committed note', citation_count: 99 }]
    }
  });
  await flush();
  assert.equal(tools(p).length, callsBeforeFullRefresh);
  const noteInputAfterRebuild = p.document.querySelector('#mainPapersList .inline-note-input[data-paper-key="draft-p1"]');
  assert.ok(noteInputAfterRebuild);
  assert.equal(noteInputAfterRebuild.value, 'Uncommitted draft in progress...');
  assert.equal(noteInputAfterRebuild.focused, true);
});


test('configuration uses one stable toggle and preserves all save and clear field contracts', async () => {
  const p = makePanel();
  await initialize(p);
  const byId = id => p.document.getElementById(id);
  const toggle = byId('btnToggleConfig');
  assert.equal(toggle.tagName, 'BUTTON');
  toggle.click();
  p.updatePanelData(emptyState());
  assert.equal(byId('btnToggleConfig'), toggle);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  const fields = {
    cfgSciverseKey: 'sciverseApiKey', cfgAi4scholarKey: 'ai4scholarApiKey',
    cfgMineruToken: 'mineruApiToken', cfgEasyscholarKey: 'easyscholarSecretKey',
    cfgOpenalexKey: 'openalexApiKey', cfgS2Key: 's2ApiKey',
    cfgExaKey: 'exaApiKey', cfgSerperKey: 'serperApiKey',
  };
  for (const [id, arg] of Object.entries(fields)) set(p, id, ' Bearer sample ' + arg + ' ');
  set(p, 'cfgPoliteEmail', 'example@example.org');
  p.document.querySelector('.api-vis-btn[data-target="cfgExaKey"]').click();
  await click(p, 'btnCloseConfig');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(byId('cfgExaKey').type, 'password');
  toggle.click();
  await click(p, 'btnSaveConfig');
  const saved = tools(p).at(-1).params.arguments;
  for (const arg of Object.values(fields)) {
    assert.equal(saved[arg], (arg === 'easyscholarSecretKey' ? 'sample' : 'sample ') + arg);
  }
  assert.equal(saved.politeEmail, 'example@example.org');
  answer(p);
  await flush();
  await click(p, 'btnClearSavedKeys');
  await click(p, 'confirmActionCancel');
  assert.equal(tools(p).length, 1);
  assert.equal(byId('cfgExaKey').value, 'sample exaApiKey');
  await click(p, 'btnClearSavedKeys');
  await click(p, 'confirmActionAccept');
  assert.deepEqual([...tools(p).at(-1).params.arguments.clearKeys].sort(), Object.values(fields).sort());
  answer(p);
  await flush();
  for (const id of Object.keys(fields)) assert.equal(byId(id).value, '');
});

test('settings retain drafts across refresh and retries, and save only the submitted changes', async () => {
  const p = makePanel();
  await initialize(p);
  const byId = id => p.document.getElementById(id);
  const data = {
    ...emptyState(),
    configStatus: { exa_api_key: { configured: true, source: 'systemEnv', masked: 'ex••12' } },
    settings: { zoteroUrl: 'http://127.0.0.1:23119', doc2mdSubdir: 'docs' }
  };
  p.updatePanelData(data);
  await click(p, 'btnToggleConfig');
  assert.equal(byId('badgeExaKey').textContent, '环境变量');
  assert.equal(byId('cfgExaKey').value, '');
  const input = byId('cfgZoteroUrl');
  const change = value => {
    input.value = value;
    input.dispatchEvent({ type: 'input', bubbles: true });
  };
  const first = 'http://127.0.0.1:23120';
  const second = 'http://127.0.0.1:23121';
  change(first);
  p.notify(data);
  assert.equal(input.value, first);
  assert.equal(byId('zoteroStatus').textContent, '待保存');
  await click(p, 'btnSaveConfig');
  assert.deepEqual({ ...tools(p).at(-1).params.arguments }, { zoteroUrl: first });
  p.reply(tools(p).at(-1), { isError: true, structuredContent: { error: { message: 'save failed' } } });
  await flush();
  assert.equal(byId('btnSaveConfig').classList.contains('hidden'), false);
  assert.equal(input.value, first);
  await click(p, 'btnSaveConfig');
  change(second);
  answer(p, { ...data, settings: { zoteroUrl: first } });
  await flush();
  assert.equal(input.value, second);
  assert.equal(byId('zoteroStatus').textContent, '待保存');
  input.dispatchEvent({ type: 'keydown', key: 'Enter', isComposing: true, bubbles: true });
  await flush();
  assert.equal(tools(p).length, 2);
  input.dispatchEvent({ type: 'keydown', key: 'Enter', bubbles: true });
  await flush();
  assert.deepEqual({ ...tools(p).at(-1).params.arguments }, { zoteroUrl: second });
  answer(p, { ...data, settings: { zoteroUrl: second } });
  await flush();
  assert.equal(byId('btnSaveConfig').classList.contains('hidden'), true);
  assert.equal(byId('zoteroStatus').textContent, '未连接');
});

test('extended channels use the same portal and focus target as configuration', async () => {
  const p = makePanel();
  await initialize(p);
  for (const [channel, target] of [['sciverse:meta-search', 'cfgSciverseKey'], ['ai4s:patents', 'cfgAi4scholarKey'],
    ['serper:patents', 'cfgSerperKey'], ['exa:auto', 'cfgExaKey']]) {
    const select = p.document.getElementById('qExtChannel');
    select.value = channel;
    select.dispatchEvent({ type: 'change' });
    const portal = p.document.querySelector('.api-get-link-btn[data-target-input="' + target + '"]');
    assert.equal(p.document.getElementById('btnGetExtKeyLink').dataset.url, portal.dataset.url);
    await click(p, 'btnJumpConfigFromSerper');
    assert.equal(p.document.getElementById(target).focused, true);
  }
});

test('filter counters and normalized rows agree on exclusions, PDF sources and blank abstracts', async () => {
  const p = makePanel();
  await initialize(p);
  const papers = [
    { ...paper('A'), venue_rank: { is_top_tier: true }, local_pdf_path: 'sample.pdf' },
    { ...paper('B'), candidate_pdf_urls: ['https://example.org/file.pdf'], abstract: '   ', zotero_match: { matched: true } },
    { ...paper('C'), primary_pdf_url: 'https://example.org/c.pdf' },
    { ...paper('arxiv'), identifiers: { arxiv: ['2501.12345'] } },
    { ...paper('legacy'), pdfUrl: 'https://example.org/legacy.pdf' },
    { ...paper('oa'), oa_locations: [{url: 'https://example.org/article-pdf/full'}] },
    { ...paper('D'), venue_rank: { is_top_tier: true }, handoff_stage: 'excluded', local_pdf_path: 'skipped.pdf' },
  ];
  p.updatePanelData({ ...emptyState(), activeRun: { runId: 'example', papers } });
  const available = ['A', 'B', 'C', 'arxiv', 'legacy', 'oa'];
  const unlinked = available.filter(key => key !== 'B');
  const expected = { top_tier: ['A'], has_pdf: available, not_in_zotero: unlinked,
    has_abstract: unlinked, excluded: ['D'], all: [...available, 'D'] };
  for (const [key, shown] of Object.entries(expected)) {
    const control = p.document.querySelector(`.filter-chip[data-flt="${key}"]`);
    assert.ok(control.textContent.includes(`(${shown.length})`));
    control.click();
    const rows = p.document.getElementById('mainPapersList').querySelectorAll('.paper-card');
    assert.deepEqual(rows.map(row => row.dataset.paperKey), shown);
    assert.equal(control.tagName, 'BUTTON');
    assert.equal(control.getAttribute('aria-pressed'), 'true');
  }
  p.state.selectedPapers.add('arxiv');
  await click(p, 'btnBatchDownloadPdf');
  assert.equal(tools(p).at(-1).params.arguments.pdfUrl, 'https://arxiv.org/pdf/2501.12345.pdf');
  answer(p, {});
  await flush();
  const first = p.document.querySelector('.batch-paper');
  first.click();
  assert.equal(p.document.getElementById('detailTitle').textContent, 'Title A');
});

test('rapid favorite clicks and Enter followed by change submit once and permit retry', async () => {
  const p = makePanel();
  await initialize(p);
  const data = { ...emptyState(), activeRun: { runId: 'test', run: {}, papers: [paper('sample')] } };
  p.notify(data);
  const favorite = p.document.querySelector('#mainPapersList .basket-toggle-btn');
  favorite.click();
  favorite.click();
  await flush();
  assert.equal(tools(p).length, 1);
  assert.equal(favorite.getAttribute('aria-busy'), 'true');
  answer(p, data);
  await flush();
  assert.equal(favorite.getAttribute('aria-busy'), 'false');
  const note = p.document.querySelector('#mainPapersList .inline-note-input');
  note.value = 'a draft';
  note.dispatchEvent({ type: 'input' });
  note.dispatchEvent({ type: 'keydown', key: 'Enter' });
  note.dispatchEvent({ type: 'change' });
  await flush();
  assert.equal(tools(p).length, 2);
  p.reply(tools(p).at(-1), { isError: true, structuredContent: { error: 'offline' } });
  await flush();
  assert.equal(p.document.getElementById('bannerBox').getAttribute('role'), 'alert');
  note.dispatchEvent({ type: 'keydown', key: 'Enter' });
  await flush();
  assert.equal(tools(p).length, 3);
  assert.equal(tools(p).at(-1).params.arguments.user_note, 'a draft');
  answer(p, data);
  await flush();
  assert.ok([...p.timers.values()].some(timer => timer.ms === 7000));
  p.window.dispatchEvent({ type: 'pagehide' });
  assert.equal(p.timers.size, 0);
});

test('reference queries stay local, stop waiting without retrying, and reject stale replies after switching articles', async () => {
  const p = makePanel();
  await initialize(p);
  const papers = [paper('A'), paper('B')];
  const data = { ...emptyState(), activeRun: { runId: 'main', papers }, recentRuns: [{ runId: 'main' }, { runId: 'ref' }] };
  const related = { ...data, subRun: { runId: 'ref', papers: [paper('late')] } };
  p.updatePanelData(data);
  p.inspectPaper(papers[0]);
  const trigger = p.document.querySelector('.drw-rel-btn');
  const status = p.document.getElementById('lookupStatus');
  trigger.click();
  trigger.click();
  await flush();
  const req = tools(p)[0];
  assert.equal(tools(p).length, 1);
  assert.equal(req.params.arguments.preserveActiveRun, true);
  assert.equal(p.state.busy, false);
  assert.equal(p.document.getElementById('btnExecSearch').disabled, false);
  assert.ok(p.document.getElementById('bannerBox').classList.contains('hidden'));
  assert.ok(status.classList.contains('hidden'));
  const [id, tick] = [...p.timers].find(([, timer]) => timer.ms === 300);
  p.timers.delete(id);
  tick.fn();
  assert.ok(!status.classList.contains('hidden'));
  assert.match(status.textContent, /正在查询.*停止等待/s);
  status.querySelector('button').click();
  await flush();
  assert.equal(trigger.getAttribute('aria-busy'), 'false');
  assert.equal(p.pendingRpc.size, 0);
  assert.equal(p.timers.size, 0);
  p.reply(req, { structuredContent: related });
  await flush();
  assert.equal(tools(p).length, 1);
  assert.equal(p.state.inlineSubRuns.size, 0);
  trigger.click();
  await flush();
  const previous = tools(p).at(-1);
  p.closeDetailView();
  p.inspectPaper(papers[1]);
  p.reply(previous, { structuredContent: related });
  await flush();
  assert.equal(p.document.getElementById('detailTitle').textContent, 'Title B');
  assert.doesNotMatch(p.document.getElementById('drwInlineRelatedMount').textContent, /Title late/);
  assert.equal(p.state.inlineSubRuns.size, 0);
  assert.equal(p.timers.size, 0);
});

test('author and citation requests recover from timeout and denial and supersede old lookups without replay', async () => {
  const p = makePanel();
  await initialize(p);
  const item = { ...paper('seed'), authors: [{ name: 'A Lin', identifiers: { openalex: ['A100'] } }] };
  const data = { ...emptyState(), activeRun: { runId: 'main', papers: [item] }, recentRuns: [{ runId: 'main' }, { runId: 'ref' }] };
  p.updatePanelData(data);
  p.inspectPaper(item);
  const status = p.document.getElementById('lookupStatus');
  const author = p.document.querySelector('.anchor-author-btn[data-prov="openalex"]');
  const cites = p.document.querySelector('.drw-rel-btn[data-rel="citations"]');
  author.click();
  await flush();
  const first = tools(p).at(-1);
  assert.equal(first.params.arguments.authorId, 'A100');
  assert.equal(first.params.arguments.preserveActiveRun, true);
  const timerId = p.pendingRpc.get(first.id).timer;
  const timeout = p.timers.get(timerId);
  p.timers.delete(timerId);
  timeout.fn();
  await flush();
  assert.match(status.textContent, /超时/);
  assert.equal(p.pendingRpc.size, 0);
  assert.equal(p.timers.size, 0);
  assert.equal(tools(p).length, 1);
  author.click();
  await flush();
  p.reply(tools(p).at(-1), { isError: true, content: [{ text: 'Permission denied' }] });
  await flush();
  assert.match(status.textContent, /Permission denied/);
  assert.equal(author.getAttribute('aria-busy'), 'false');
  cites.click();
  await flush();
  const stale = tools(p).at(-1);
  author.click();
  await flush();
  const latest = tools(p).at(-1);
  assert.equal(latest.params.name, 'search_author');
  assert.equal(tools(p).length, 4);
  answer(p, { ...data, subRun: { runId: 'ref', papers: [paper('chosen')] } });
  p.reply(stale, { isError: true, content: [{ text: 'late failure' }] });
  await flush();
  assert.ok(status.classList.contains('hidden'));
  assert.equal(p.document.getElementById('bannerBox').classList.contains('hidden'), true);
  assert.match(p.document.getElementById('drwInlineRelatedMount').textContent, /Title chosen/);
  assert.equal(p.state.inlineSubRuns.get(item.paper_key).bundle.runId, 'ref');
  assert.equal(p.pendingRpc.size, 0);
  assert.equal(p.timers.size, 0);
});

test('leaving while an inline action is queued prevents dispatch and does not reopen a dismissed paper', async () => {
  const p = makePanel();
  await initialize(p);
  const item = paper('A');
  const data = { ...emptyState(), activeRun: { runId: 'main', papers: [item] } };
  p.updatePanelData(data);
  p.inspectPaper(item);
  await click(p, 'drwToggleBasket');
  p.document.querySelector('.drw-rel-btn').dispatchEvent({ type: 'click' });
  p.closeDetailView();
  answer(p, data);
  await flush();
  assert.equal(tools(p).length, 1);
  assert.equal(p.state.busy, false);
  assert.equal(p.pendingRpc.size, 0);
  assert.ok(p.document.getElementById('detailViewContainer').classList.contains('hidden'));
  p.inspectPaper(item);
  p.document.querySelector('.drw-rel-btn').click();
  await flush();
  p.window.dispatchEvent({ type: 'pagehide' });
  await flush();
  assert.equal(p.pendingRpc.size, 0);
  assert.equal(p.timers.size, 0);
});

test('search paths retain real sibling branches, distinguish them from visits and prune removed runs', async () => {
  const p = makePanel();
  await initialize(p);
  const seed = paper('seed');
  const start = { runId: 'topic', action: 'search', humanTitle: '检索：「Photocatalysis」', paperCount: 1 };
  const unknown = { runId: 'legacy', action: 'author', humanTitle: '学者：Existing work' };
  const root = { runId: start.runId, papers: [seed], run: { humanSummary: {title: start.humanTitle} } };
  const state = { ...emptyState(), activeRun: root, recentRuns: [start, unknown], runNavHistory: [unknown, start] };
  const node = id => p.document.querySelector(`.run-path-item[data-run-id="${id}"]`);
  const parent = id => node(id).parentElement.parentElement.parentElement.querySelector('.run-path-item')?.dataset.runId;
  p.updatePanelData(state);
  p.inspectPaper(seed);
  for (const rel of ['references', 'citations']) {
    p.document.querySelector(`.drw-rel-btn[data-rel="${rel}"]`).click();
    await flush();
    assert.equal(tools(p).at(-1).params.arguments.relation, rel);
    const subRun = {runId: rel, papers: [paper(rel)]};
    state.recentRuns.push({runId: rel, action: 'related', humanTitle: rel, paperCount: 1});
    answer(p, { ...state, subRun });
    await flush();
    assert.equal(parent(rel), 'topic');
  }
  p.closeDetailView();
  await click(p, 'btnRunPath');
  assert.equal(p.document.querySelectorAll('.run-path-item').length, 4);
  assert.equal(node('legacy').parentElement.parentElement.id, 'runPathList');
  assert.equal(node('topic').getAttribute('aria-current'), 'page');
  const before = tools(p).length;
  node('citations').click();
  node('references').click();
  await flush();
  assert.equal(tools(p).length, before + 1);
  assert.deepEqual({ ...tools(p).at(-1).params.arguments }, { operation: 'load', runId: 'citations' });
  const loaded = { ...state, activeRun: { runId: 'citations', papers: [paper('citations')] } };
  answer(p, loaded);
  await flush();
  assert.equal(p.document.getElementById('btnRunPath').getAttribute('aria-expanded'), 'false');
  assert.equal(node('citations').getAttribute('aria-current'), 'page');
  assert.equal(parent('references'), 'topic');
  assert.equal(p.document.querySelectorAll('.run-path-item').length, 4);
  p.updatePanelData({ ...loaded, recentRuns: [unknown, loaded.activeRun], runNavHistory: [unknown, loaded.activeRun] });
  assert.equal(node('references'), null);
  assert.equal(node('topic'), null);
  assert.equal(node('citations').parentElement.parentElement.id, 'runPathList');
  assert.equal(p.document.getElementById('btnNavBackRun').disabled, true);
  p.updatePanelData(emptyState());
  assert.equal(p.state.runOrigins.size, 0);
  assert.equal(p.document.querySelectorAll('.run-path-item').length, 0);
});

test('search path titles escape external text, avoid exposing paths and keep long queries readable', () => {
  const p = makePanel();
  const title = '<span>Research</span> ' + 'unbroken'.repeat(40);
  const prev = { runId: 'private', humanTitle: 'PDF C:\\Users\\Research\\article.pdf' };
  p.updatePanelData({ ...emptyState(), activeRun: { runId: 'long', run: { humanSummary: {title} } },
    runNavHistory: [prev], recentRuns: [prev] });
  const nav = p.document.getElementById('runSessionNavBar');
  assert.ok(nav.querySelector('#btnRunPath').textContent.includes(title));
  assert.ok(!nav.innerHTML.includes('<span>Research</span>'));
  assert.ok(!nav.innerHTML.includes('article.pdf'));
});

test('history management selects whole rows and compares exactly two runs from older to newer', async () => {
  const p = makePanel();
  await initialize(p);
  const data = { ...emptyState(), recentRuns: [
    { runId: 'old', mtimeMs: 100, humanTitle: 'Older work' },
    { runId: 'new', mtimeMs: 300, humanTitle: 'Latest work' },
    { runId: 'middle', mtimeMs: 200, humanTitle: 'Work from yesterday' }
  ] };
  p.updatePanelData(data);
  const hidden = id => p.document.getElementById(id).classList.contains('hidden');
  assert.ok(hidden('historyTools'));
  assert.equal(p.document.querySelector('.load-run-btn').dataset.runId, 'new');
  await click(p, 'runsManageToggle');
  assert.ok(!hidden('historyTools'));
  assert.ok(hidden('btnDeleteSelectedRuns'));
  assert.equal(p.document.querySelector('.load-run-btn'), null);
  const [latest, middle, older] = p.document.querySelectorAll('.run-select-chk');
  const choose = (el, checked = true) => {
    el.checked = checked;
    el.dispatchEvent({ type: 'change' });
  };
  choose(latest);
  assert.ok(hidden('btnClearAllRuns'));
  assert.ok(hidden('btnDiffSelectedRuns'));
  assert.ok(!hidden('btnMergeSelectedRuns'));
  choose(older);
  assert.ok(!hidden('btnDiffSelectedRuns'));
  choose(middle);
  assert.ok(hidden('btnDiffSelectedRuns'));
  choose(middle, false);
  await click(p, 'btnDiffSelectedRuns');
  assert.deepEqual({ ...tools(p).at(-1).params.arguments }, { operation: 'diff', beforeRunId: 'old', afterRunId: 'new' });
  answer(p, data);
  await flush();
  await click(p, 'runsManageToggle');
  assert.equal(p.state.selectedRuns.size, 0);
  assert.ok(hidden('historyTools'));
});

test('basket filters deduplicate normalized tags and keep whole-basket citation scope explicit', async () => {
  const p = makePanel();
  await initialize(p);
  const all = { ...paper('a'), user_tags: [' all ', 'all'] };
  const other = { ...paper('b'), user_tags: ['chemistry'] };
  p.updatePanelData({ ...emptyState(), basket: [all, other], citationsPreview: { apa: 'A and B' } });
  const tag = p.document.querySelector('.basket-tag-chip[data-tag="all"]');
  assert.equal(tag.textContent.trim(), 'all 1');
  tag.click();
  assert.equal(p.document.querySelectorAll('#basketListContainer .paper-card').length, 1);
  await click(p, 'basketCiteToggle');
  const apa = p.document.querySelector('[data-cite="apa"]');
  apa.click();
  assert.equal(apa.getAttribute('aria-pressed'), 'true');
  assert.equal(p.document.getElementById('citationPreviewBox').textContent, 'A and B');
  await click(p, 'basketManageToggle');
  assert.ok(p.document.getElementById('basketCitation').classList.contains('hidden'));
  assert.equal(p.document.getElementById('basketScope').textContent, '全部 2 篇');
  p.updatePanelData(emptyState());
  assert.equal(p.document.getElementById('citationPreviewBox').textContent, '');
});

test('document sources are exclusive, selected metadata persists and removed SI files stay removed', async () => {
  const p = makePanel();
  await initialize(p);
  const item = { ...paper('parse'), local_pdf_path: 'library/main.pdf', epmc_suppl_files: ['library/main-SI.pdf'] };
  p.updatePanelData({ ...emptyState(), activeRun: { runId: 'current', papers: [item] }, basket: [item] });
  p.switchTab('doc2md');
  const get = id => p.document.getElementById(id);
  p.document.querySelector('[data-src="papers"]').click();
  assert.ok(get('doc2mdForm').classList.contains('hidden'));
  assert.equal(p.document.querySelectorAll('.doc2md-pick-local-paper-btn').length, 1);
  p.document.querySelector('.doc2md-pick-local-paper-btn').click();
  assert.equal(get('doc2mdSiFileInput').value, 'library/main-SI.pdf');
  assert.equal(get('doc2mdSiFileField').open, true);
  assert.equal(get('doc2mdForm').classList.contains('hidden'), false);
  await click(p, 'btnClearDoc2mdSiFile');
  await click(p, 'btnSwitchLocalFastEngine');
  await click(p, 'btnExecDoc2md');
  const task = tools(p).at(-1).params;
  assert.equal(task.name, 'run_doc2md');
  assert.equal(task.arguments.autoDetectSi, false);
  assert.equal(task.arguments.siPdfPath, undefined);
  assert.equal(task.arguments.paperKey, item.paper_key);
  assert.equal(task.arguments.ocrEngine, 'local_fast');
  answer(p);
  await flush();
  p.document.querySelector('[data-src="zotero"]').click();
  await click(p, 'btnLoadZoteroPdfs');
  assert.equal(tools(p).at(-1).params.name, 'list_zotero_pdf_items');
  answer(p, { zoteroPdfList: { items: [{ title: 'New item', itemKey: 'ABCD', mainPdfPath: 'library/new.pdf' }] } });
  await flush();
  p.document.querySelector('.doc2md-pick-zotero-btn').click();
  assert.equal(get('doc2mdMainFileInput').value, 'library/new.pdf');
  assert.equal(p.state.doc2mdBoundZoteroKey, 'ABCD');
  assert.equal(get('doc2mdSiFileField').open, false);
  assert.equal(p.state.doc2mdSourceMode, 'local');
});

test('document records show only measured progress and preserve disclosures during polling', async () => {
  const p = makePanel();
  await initialize(p);
  const jobs = [
    { jobId: 'running', title: 'Book', status: 'running', phaseLabel: 'OCR' },
    { jobId: 'ready', title: 'Article', status: 'completed', stats: { warnings: ['<img src=x>'] } },
    { jobId: 'resume', title: 'Slides', status: 'failed', ocrEngine: 'mineru', error: 'Quota exceeded' }
  ];
  const list = p.document.getElementById('doc2mdJobsListContainer');
  p.renderDoc2mdTab({ doc2mdJobs: jobs });
  assert.equal(list.querySelector('progress'), null);
  assert.match(list.innerHTML, /&lt;img src=x&gt;/);
  assert.doesNotMatch(list.innerHTML, /KaTeX 校验通过/);
  assert.match(list.textContent, /Quota exceeded/);
  assert.equal(list.querySelectorAll('.doc2md-del-job-btn').length, 2);
  assert.ok(list.querySelector('.doc2md-resume-btn'));
  list.querySelector('details[data-job-id="ready"]').open = true;
  jobs[0].progress = { totalPages: 45, extractedPages: 12 };
  p.renderDoc2mdTab({ doc2mdJobs: jobs });
  assert.equal(list.querySelector('progress').getAttribute('value'), '12');
  assert.match(list.textContent, /12\/45 页/);
  assert.equal(list.querySelector('details[data-job-id="ready"]').getAttribute('open'), '');
  p.window.dispatchEvent({ type: 'pagehide' });
});

test('paper drafts follow the reader across host refreshes and late save acknowledgements', async () => {
  const p = makePanel();
  await initialize(p);
  const seed = { ...paper('seed'), user_note: 'old' };
  const data = { ...emptyState(), activeRun: { runId: 'main', papers: [seed] } };
  p.notify(data);
  const type = (field, value) => {
    field.value = value;
    field.dispatchEvent({ type: 'input' });
  };
  type(p.document.querySelector('#mainPapersList .inline-note-input'), 'draft');
  p.inspectPaper(seed);
  p.document.querySelector('[data-reader="record"]').click();
  const field = id => p.document.getElementById(id);
  assert.equal(field('drwUserNoteInput').value, 'draft');
  type(field('drwUserTagsInput'), 'A');
  await click(p, 'drwSaveNoteTagsBtn');
  assert.equal(tools(p).at(-1).params.arguments.user_note, 'draft');
  type(field('drwUserNoteInput'), 'newer');
  answer(p, data);
  await flush();
  assert.equal(p.state.draftNotesByPaperKey.get(seed.paper_key), 'newer');
  assert.equal(p.state.draftTagsByPaperKey.has(seed.paper_key), false);
  p.notify({ ...data, activeRun: { runId: 'main', papers: [{ ...seed, title: 'Updated' }] } });
  assert.equal(field('detailTitle').textContent, 'Updated');
  assert.equal(field('drwUserNoteInput').value, 'newer');
  assert.equal(field('reader-record').classList.contains('hidden'), false);
  p.closeDetailView();
  assert.equal(p.document.querySelector('#mainPapersList .inline-note-input').value, 'newer');
});

test('the reader follows ambiguous author matches using their source and ID', async () => {
  const p = makePanel();
  await initialize(p);
  const seed = { ...paper('A'), authors: [{ name: 'Lin', identifiers: { openalex: ['A100'] } }] };
  const data = { ...emptyState(), activeRun: { runId: 'main', papers: [seed] } };
  p.updatePanelData(data);
  p.inspectPaper(seed);
  p.document.querySelector('.anchor-author-btn[data-prov="semantic-scholar"]').click();
  await flush();
  const match = { name: 'Lin', provider: 'semantic-scholar', author_id: '532' };
  answer(p, { ...data, subRun: { runId: 'authors', run: { author_candidates: [match] } } });
  await flush();
  p.document.querySelector('#drwInlineRelatedMount .sub-cand-works-btn').click();
  await flush();
  const args = tools(p).at(-1).params.arguments;
  assert.equal(args.authorId, '532');
  assert.equal(args.provider, 'semantic-scholar');
  answer(p, { ...data, subRun: { runId: 'works', papers: [paper('chosen')] } });
  await flush();
  assert.match(p.document.getElementById('drwInlineRelatedMount').textContent, /Title chosen/);
});

test('switching runs dispatches immediately and discards an outstanding reference response', async () => {
  const p = makePanel();
  await initialize(p);
  const data = { ...emptyState(), activeRun: { runId: 'main', papers: [paper('A')] } };
  p.updatePanelData(data);
  p.document.querySelector('#mainPapersList .rel-quick-btn').click();
  await flush();
  const first = tools(p).at(-1);
  const loaded = p.callTool('manage_runs', { operation: 'load', runId: 'other' });
  await flush();
  assert.equal(tools(p).length, 2);
  answer(p, { ...data, activeRun: { runId: 'other', papers: [] } });
  await loaded;
  p.reply(first, { structuredContent: { ...data, subRun: { runId: 'late', papers: [] } } });
  await flush();
  assert.equal(p.state.panelData.activeRun.runId, 'other');
});

test('panel persists search path lineage via parentRunId and hydrates runLineage after restart', async () => {
  const p = makePanel();
  await initialize(p);
  const seed = paper('seed');
  const root = { runId: 'root-run', action: 'search', humanTitle: '检索：「CO2RR」', paperCount: 1 };
  const branch = { runId: 'branch-run', action: 'related', humanTitle: '参考文献', paperCount: 1 };
  // Hydrate persisted server lineage directly on initial load (simulating panel restart).
  p.updatePanelData({
    ...emptyState(),
    activeRun: { runId: 'root-run', papers: [seed], run: { humanSummary: { title: root.humanTitle } } },
    recentRuns: [root, branch],
    runNavHistory: [root],
    runLineage: {
      'branch-run': { parentId: 'root-run', label: '参考文献', title: seed.title }
    }
  });
  const branchNode = p.document.querySelector('.run-path-item[data-run-id="branch-run"]');
  assert.ok(branchNode);
  assert.equal(
    branchNode.parentElement.parentElement.parentElement.querySelector('.run-path-item')?.dataset.runId,
    'root-run'
  );
  // Triggering explore_related from paper reader forwards parentRunId and originMeta for persistence.
  p.inspectPaper(seed);
  p.document.querySelector('.drw-rel-btn[data-rel="citations"]').click();
  await flush();
  const req = tools(p).at(-1);
  assert.equal(req.params.name, 'explore_related');
  assert.equal(req.params.arguments.parentRunId, 'root-run');
  assert.equal(req.params.arguments.originMeta.label, '施引文献');
});

test('localized updatePanelData skips unchanged slices and selection toggles preserve card DOM nodes', () => {
  const p = makePanel();
  const papers = [paper('p1'), paper('p2')];
  const base = {
    ...emptyState(),
    activeRun: { runId: 'run-1', papers },
    recentRuns: [{ runId: 'run-1', paperCount: 2 }],
    basket: [papers[0]],
    graphData: {
      nodes: [{ id: 'p1', paper: papers[0], title: papers[0].title, shortLabel: 'P1', year: 2024, role: 'seed' }],
      edges: []
    },
    doc2mdJobs: [{ jobId: 'job-1', title: 'Doc 1', status: 'running', progress: { extractedPages: 1, totalPages: 5 } }]
  };
  p.updatePanelData(base);
  assert.deepEqual({ ...p.state.renderStats }, { settings: 1, activeRun: 1, graph: 1, basket: 1, runs: 1, doc2md: 1 });

  // Updating only doc2mdJobs must NOT rebuild settings, activeRun, graph, basket, or runs.
  p.updatePanelData({
    ...base,
    doc2mdJobs: [{ jobId: 'job-1', title: 'Doc 1', status: 'running', progress: { extractedPages: 3, totalPages: 5 } }]
  });
  assert.deepEqual({ ...p.state.renderStats }, { settings: 1, activeRun: 1, graph: 1, basket: 1, runs: 1, doc2md: 2 });

  // Updating only basket must NOT rebuild graph (when graphData is explicit) or settings or doc2md.
  p.updatePanelData({
    ...base,
    doc2mdJobs: [{ jobId: 'job-1', title: 'Doc 1', status: 'running', progress: { extractedPages: 3, totalPages: 5 } }],
    basket: papers
  });
  assert.deepEqual({ ...p.state.renderStats }, { settings: 1, activeRun: 1, graph: 1, basket: 2, runs: 1, doc2md: 2 });

  // Select-all and clear-selection toggle checkboxes in place without replacing paper card nodes.
  const firstCardBefore = p.document.querySelector('#mainPapersList > .paper-card');
  const chkAll = p.document.getElementById('chkSelectAllPapers');
  chkAll.checked = true;
  chkAll.dispatchEvent({ type: 'change', target: chkAll });
  assert.equal(p.document.querySelector('#mainPapersList > .paper-card'), firstCardBefore);
  assert.equal(p.state.selectedPapers.size, 2);
  p.document.getElementById('clearPaperSelection').click();
  assert.equal(p.document.querySelector('#mainPapersList > .paper-card'), firstCardBefore);
  assert.equal(p.state.selectedPapers.size, 0);
});

test('palette switcher persists data-palette, preserves settings status label, and history/doc2md fallbacks render cleanly', () => {
  const p = makePanel();
  const label = p.document.getElementById('paletteStateLabel');
  assert.equal(label.dataset.source, '暖纸');
  const slateBtn = p.document.querySelector('[data-palette-choice="slate"]');
  assert.ok(slateBtn);
  slateBtn.click();
  assert.equal(p.document.documentElement.dataset.palette, 'slate');
  assert.equal(label.textContent, '月白');
  assert.equal(label.dataset.source, '月白');
  assert.equal(slateBtn.getAttribute('aria-pressed'), 'true');
  // Refreshing settings via updatePanelData triggers syncConfigEdits and must preserve the palette label.
  p.updatePanelData(emptyState());
  assert.equal(label.textContent, '月白');

  // Runs without createdAt receive .no-time class; doc2md jobs fall back cleanly on textbook mode and sourceName.
  p.updatePanelData({
    ...emptyState(),
    recentRuns: [{ runId: 'r-notime', command: 'search', humanTitle: 'Untitled No-Time Run', count: 5, status: 'ok' }],
    doc2mdJobs: [{ jobId: 'job-tb-1', mode: 'textbook', status: 'running', sourceName: 'Handbook_Ch04.pdf', progress: { currentPage: 4, totalPages: 12 } }]
  });
  const historyRow = p.document.getElementById('runsListContainer').querySelector('.history-row');
  assert.ok(historyRow && historyRow.classList.contains('no-time'));
  assert.match(historyRow.textContent, /5 条结果/);
  const jobRecord = p.document.getElementById('doc2mdJobsListContainer').querySelector('.parse-record');
  assert.ok(jobRecord);
  assert.match(jobRecord.textContent, /Handbook_Ch04\.pdf/);
  assert.match(jobRecord.textContent, /教材或专著/);
  assert.match(jobRecord.textContent, /4\/12 页/);
});

test('report.md stays inside run options, sendToChat inserts concise drafts without raw JSON, and Markdown preview renders math, tables and inline images', async () => {
  const drafts = [];
  const copied = [];
  const p = makePanel({
    clipboard: { writeText: async (text) => { copied.push(text); } }
  });
  const initPromise = p.ensureInitialized();
  await flush();
  const initReq = p.posted.find((m) => m.method === 'ui/initialize');
  p.reply(initReq, {
    protocolVersion: '2026-01-26',
    hostCapabilities: { serverTools: {}, openLinks: {}, draft: {} },
    hostContext: { theme: 'light', locale: 'zh-CN' }
  });
  await initPromise;

  const samplePaper = {
    ...paper('mxene'),
    title: 'Progression in the Oxidation Stability of MXenes',
    year: 2023,
    authors: [{ name: 'Razium Ali Soomro' }, { name: 'Peng Zhang' }, { name: 'Baomin Fan' }, { name: 'Yi Wei' }],
    venue: 'Nano-Micro Letters',
    venue_rank: { is_top_tier: true, if: 38.5, badges: ['🏆 材料科学1区 TOP', 'JCR Q1', 'IF 38.5'] },
    local_pdf_path: 'F:/papers/mxene.pdf'
  };

  // 1. report.md lives inside <details class="run-options"> rather than above #resultsFilterToolbar.
  p.updatePanelData({
    ...emptyState(),
    activeRun: {
      runId: 'run-clean',
      run: { command: 'search', status: 'success', query: { text: 'MXenes' } },
      papers: [samplePaper],
      deliverableFiles: [{ path: 'report.md', size: 4096 }]
    }
  });
  assert.equal(p.document.querySelector('.run-deliverables'), null);
  const reportBtn = p.document.querySelector('.run-options .run-file-btn');
  assert.ok(reportBtn);
  assert.match(reportBtn.textContent, /查看检索报告/);

  // 2. Clicking "发送到对话分析" dispatches ui/insert-draft with concise human-readable Markdown and NO raw JSON / ui/update-model-context.
  p.inspectPaper(samplePaper);
  const postedBefore = p.posted.length;
  const sendBtn = p.document.getElementById('drwSendPaperChat');
  sendBtn.click();
  await flush();
  const newMsgs = p.posted.slice(postedBefore);
  assert.equal(newMsgs.some((m) => m.method === 'ui/update-model-context'), false);
  assert.equal(newMsgs.some((m) => m.method === 'ui/message'), false);
  const draftReq = newMsgs.find((m) => m.method === 'ui/insert-draft');
  assert.ok(draftReq);
  assert.match(draftReq.params.text, /Progression in the Oxidation Stability of MXenes/);
  assert.match(draftReq.params.text, /材料科学1区 TOP/);
  assert.doesNotMatch(draftReq.params.text, /"cas_small"|"journal_info"|🏆/);
  drafts.push(draftReq.params.text);
  p.reply(draftReq, { status: 'applied' });
  await flush();
  assert.match(p.document.getElementById('bannerText').textContent, /已填入对话框草稿/);

  // 3. Blocked composer falls back cleanly to clipboard copy.
  sendBtn.click();
  await flush();
  const blockedReq = p.posted.at(-1);
  assert.equal(blockedReq.method, 'ui/insert-draft');
  p.reply(blockedReq, { status: 'blocked' });
  await flush();
  assert.equal(copied.length, 1);
  assert.match(p.document.getElementById('bannerText').textContent, /复制到剪贴板/);

  // 4. Error toast strips internal [sanmu-paper-search error] prefix.
  p.closeDetailView();
  reportBtn.click();
  await flush();
  const readReq = tools(p).at(-1);
  assert.equal(readReq.params.name, 'read_run_file');
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  p.reply(readReq, {
    structuredContent: {
      runId: 'run-clean',
      relativePath: 'report.md',
      fullPath: 'C:/runs/run-clean/report.md',
      size: 4096,
      isText: true,
      isMarkdown: true,
      content: [
        '# MXene Report',
        '',
        'Formula $\\mathbf{M}_{n + 1}\\mathbf{X}_n\\mathbf{T}_x$ and $\\ce{Ti3C2Tx}$ with <script>alert(1)</script>.',
        '',
        '$$\\frac{\\Delta G}{R T} = \\sqrt{k}$$',
        '',
        '| Catalyst | AQY (%) |',
        '| --- | ---: |',
        '| Ni/NiOx | 28.5 |',
        '',
        '![Fig 1](fig1.png)'
      ].join('\n'),
      inlineImages: { 'fig1.png': tinyPng }
    }
  });
  await flush();
  const preview = p.document.getElementById('fileMdPreview');
  assert.ok(preview);
  const detailHtml = p.document.getElementById('detailBody').innerHTML;
  assert.match(detailHtml, /<h1 class="md-h1">MXene Report<\/h1>/);
  assert.match(detailHtml, /<math /);
  assert.match(detailHtml, /<mfrac>/);
  assert.match(detailHtml, /<msqrt>/);
  assert.match(detailHtml, /<table class="md-table">/);
  assert.match(detailHtml, /data:image\/png;base64,/);
  assert.ok(!detailHtml.includes('<script>'));

  // 5. File preview offers Source toggle and "打开文件位置" (revealInFolder: true).
  const toggleBtn = p.document.getElementById('btnToggleMdSource');
  assert.ok(toggleBtn);
  toggleBtn.click();
  assert.equal(preview.classList.contains('hidden'), true);
  assert.equal(p.document.getElementById('fileRawSource').classList.contains('hidden'), false);
  const revealBtn = p.document.getElementById('btnRevealFileDir');
  assert.ok(revealBtn);
  revealBtn.click();
  await flush();
  assert.equal(tools(p).at(-1).params.name, 'read_run_file');
  assert.equal(tools(p).at(-1).params.arguments.revealInFolder, true);
  p.reply(tools(p).at(-1), { isError: true, content: [{ text: '[sanmu-paper-search error] 打开失败' }] });
  await flush();
  assert.equal(p.document.getElementById('bannerText').textContent, '打开失败');
});

test('v1.12.0 P1 UX: RIS tab, scoped basket export, batch Zotero, single-channel test/clear, storage prune, local PDF picker & doc2md cancel', async () => {
  const p = makePanel();
  await initialize(p);
  const a = { ...paper('expA', 'Catalysis Paper A'), user_tags: ['catalysis'] };
  const b = { ...paper('expB', 'Battery Paper B'), user_tags: ['battery'] };
  p.updatePanelData({
    ...emptyState(),
    configStatus: { zotero_local: { online: true }, openalex_api_key: { configured: true, source: 'panel' } },
    activeRun: { runId: 'run-p1', papers: [a, b], run: { status: 'success' } },
    basket: [a, b],
    citationsPreview: { gbt7714: '[1] A', bibtex: '@article{a}', apa: 'A', ris: 'TY  - JOUR\nER  -' },
    doc2mdJobs: [{ jobId: 'job-run-1', title: 'Running Paper', mode: 'research', ocrEngine: 'mineru', status: 'running', phase: 'ocr_polling', phaseLabel: 'OCR中' }]
  });

  // 1. RIS citation tab + tag-scoped basket export & batch Zotero
  p.switchTab('basket');
  p.document.querySelector('.basket-tag-chip[data-tag="catalysis"]').click();
  await click(p, 'basketCiteToggle');
  p.document.querySelector('[data-cite="ris"]').click();
  assert.equal(p.document.getElementById('citationPreviewBox').textContent, 'TY  - JOUR\nER  -');
  await click(p, 'basketManageToggle');
  const tagOnlyChk = p.document.getElementById('chkBasketActiveTagOnly');
  tagOnlyChk.checked = true;
  await click(p, 'btnExportBasketBib');
  assert.equal(tools(p).at(-1).params.name, 'manage_basket');
  assert.equal(tools(p).at(-1).params.arguments.action, 'export_files');
  assert.equal(tools(p).at(-1).params.arguments.format, 'bibtex');
  assert.equal(tools(p).at(-1).params.arguments.tag, 'catalysis');
  p.reply(tools(p).at(-1), { structuredContent: { exportResult: { exportedPath: 'C:/out/p.bib', count: 1 } } });
  await flush();

  await click(p, 'btnBatchSaveBasketToZotero');
  assert.equal(tools(p).at(-1).params.arguments.action, 'batch_save_to_zotero');
  assert.equal(tools(p).at(-1).params.arguments.tag, 'catalysis');
  p.reply(tools(p).at(-1), { structuredContent: { ...emptyState(), batchZoteroResult: { savedCount: 1, existingCount: 0, failedCount: 0 } } });
  await flush();

  // 2. Single-channel test button & storage info in Settings
  p.document.getElementById('btnToggleConfig').click();
  const testBtn = p.document.querySelector('.api-test-btn[data-channel="openalex_api_key"]');
  assert.ok(testBtn);
  testBtn.click();
  await flush();
  assert.equal(tools(p).at(-1).params.name, 'doctor_status');
  assert.equal(tools(p).at(-1).params.arguments.testChannel, 'openalex_api_key');
  p.reply(tools(p).at(-1), { structuredContent: { channelTest: { channel: 'openalex_api_key', ok: true, latencyMs: 120, detail: 'OpenAlex 连通正常' } } });
  await flush();
  assert.match(p.document.getElementById('bannerText').textContent, /OpenAlex 连通正常/);

  await click(p, 'btnCheckStorage');
  assert.equal(tools(p).at(-1).params.name, 'manage_runs');
  assert.equal(tools(p).at(-1).params.arguments.operation, 'storage_info');
  p.reply(tools(p).at(-1), { structuredContent: { storage: { runsCount: 4, runsBytes: 2048000, doc2mdJobsCount: 1, doc2mdJobsBytes: 512000, totalBytes: 2560000 } } });
  await flush();
  assert.match(p.document.getElementById('storageInfoSummary').textContent, /检索批次 4 条/);
  p.document.getElementById('btnCloseConfig').click();

  // 3. Running doc2md job renders cancel button and dispatches manage_doc2md(action: "cancel")
  p.updatePanelData({
    ...emptyState(),
    doc2mdJobs: [{ jobId: 'job-run-1', title: 'Running Paper', mode: 'research', ocrEngine: 'mineru', status: 'running', phase: 'ocr_polling', phaseLabel: 'OCR中' }]
  });
  p.switchTab('doc2md');
  const cancelBtn = p.document.querySelector('.doc2md-cancel-btn[data-job-id="job-run-1"]');
  assert.ok(cancelBtn);
  cancelBtn.click();
  await flush();
  await click(p, 'confirmActionAccept');
  assert.equal(tools(p).at(-1).params.name, 'manage_doc2md');
  assert.equal(tools(p).at(-1).params.arguments.action, 'cancel');
  assert.equal(tools(p).at(-1).params.arguments.jobId, 'job-run-1');
  p.reply(tools(p).at(-1), { structuredContent: emptyState() });
  await flush();

  // 4. Truncated file preview supports "继续加载下一段" pagination (opened via real doc2md preview button)
  p.updatePanelData({
    ...emptyState(),
    doc2mdJobs: [{
      jobId: 'job-done-1', title: 'Long Paper', mode: 'research', ocrEngine: 'local_fast', status: 'completed',
      outDir: 'C:/runs/run-p1', stats: { primaryMarkdownPath: 'C:/runs/run-p1/long.md', markdownCount: 1, totalImageCount: 0, formulaCount: 0, mathPassed: true }
    }]
  });
  const viewMdBtn = p.document.querySelector('.doc2md-view-md-btn');
  assert.ok(viewMdBtn);
  viewMdBtn.click();
  await flush();
  p.reply(tools(p).at(-1), {
    structuredContent: {
      runId: 'local', relativePath: 'C:/runs/run-p1/long.md', fullPath: 'C:/runs/run-p1/long.md',
      size: 200000, isText: true, isMarkdown: true, truncated: true, offset: 0, nextOffset: 120000, totalChars: 180000,
      content: '# Part 1\n\nFirst section.'
    }
  });
  await flush();
  const nextSliceBtn = p.document.getElementById('btnLoadNextFileSlice');
  assert.ok(nextSliceBtn);
  nextSliceBtn.click();
  await flush();
  assert.equal(tools(p).at(-1).params.name, 'read_run_file');
  assert.equal(tools(p).at(-1).params.arguments.offset, 120000);
  p.reply(tools(p).at(-1), {
    structuredContent: {
      runId: 'local', relativePath: 'C:/runs/run-p1/long.md', fullPath: 'C:/runs/run-p1/long.md',
      size: 200000, isText: true, isMarkdown: true, truncated: false, offset: 120000, nextOffset: null, totalChars: 180000,
      content: '\n\n## Part 2\n\nSecond section.'
    }
  });
  await flush();
  assert.match(p.document.getElementById('fileMdPreview').innerHTML, /Part 2/);
  assert.equal(p.document.getElementById('filePreviewPager').classList.contains('hidden'), true);
});

test('P2 bilingual en/zh UI localization round-trip and dynamic default quick-dir chip', async () => {
  const p = makePanel();
  await initialize(p);
  p.updatePanelData({
    ...emptyState(),
    settings: { zoteroUrl: 'http://127.0.0.1:23119', exportSubdir: 'my-vault/papers', doc2mdSubdir: 'my-vault/notes', uiLanguage: 'zh' }
  });
  const lang = p.document.getElementById('uiLanguage');
  lang.value = 'en';
  lang.dispatchEvent({ type: 'change' });
  await flush();
  assert.equal(p.document.getElementById('configTitle').textContent, 'Settings');
  assert.equal(p.document.getElementById('btnExportBasketBib').textContent, 'Export .bib');
  assert.equal(p.document.getElementById('btnExportGraphSvg').textContent, 'Export SVG');
  assert.equal(p.document.getElementById('parseHeading').textContent, 'Document Parsing');
  assert.equal(p.document.getElementById('btnBackToList').textContent, 'Back to list');
  assert.equal(p.document.querySelector('.wordmark h1').textContent, 'Literature Search');
  assert.equal(p.document.documentElement.lang, 'en');
  p.reply(tools(p).at(-1), { structuredContent: { appearance: { uiLanguage: 'en' } } });
  await flush();

  // Switch back to zh and verify lossless restoration
  lang.value = 'zh';
  lang.dispatchEvent({ type: 'change' });
  await flush();
  assert.equal(p.document.getElementById('configTitle').textContent, '设置');
  assert.equal(p.document.getElementById('btnExportBasketBib').textContent, '导出 .bib');
  assert.equal(p.document.getElementById('parseHeading').textContent, '文档解析');
  assert.equal(p.document.querySelector('.wordmark h1').textContent, '文献检索');
  assert.equal(p.document.documentElement.lang, 'zh-CN');
  p.reply(tools(p).at(-1), { structuredContent: { appearance: { uiLanguage: 'zh' } } });
  await flush();

  // Dynamic default quick-dir chip resolves to configured doc2mdSubdir
  p.document.getElementById('doc2mdSaveDirInput').value = 'other-dir';
  const defChip = p.document.querySelector('.doc2md-quick-dir-chip[data-dir="__default__"]');
  assert.ok(defChip);
  defChip.click();
  assert.equal(p.document.getElementById('doc2mdSaveDirInput').value, 'my-vault/notes');
});
