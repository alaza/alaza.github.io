/* Interactive agent graph: a request travels User → ASR → NLU → Orchestrator → agents → Insight → User.
   Hover a node for its role, drag nodes, click "User" or the button to send a new request. */
(() => {
  const root = document.getElementById('agentGraph');
  if (!root) return;
  const svg = root.querySelector('svg');
  const logEl = root.querySelector('.ag-log');
  const btn = root.querySelector('.ag-send');
  const tip = root.querySelector('.ag-tip');
  const NS = 'http://www.w3.org/2000/svg';
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Positions are fractions of the drawing area: w = wide layout, n = narrow (phone) layout.
  const NODES = [
    { id: 'user',      label: 'User',          desc: 'Asks by voice or chat',                                   w: [0.05, 0.42], n: [0.15, 0.06] },
    { id: 'asr',       label: 'ASR',           desc: 'Speech recognition: turns audio into text',              w: [0.19, 0.42], n: [0.50, 0.06] },
    { id: 'nlu',       label: 'NLU · intent',  desc: 'Language understanding: intent and entities',            w: [0.335, 0.42], n: [0.83, 0.06] },
    { id: 'orch',      label: 'Orchestrator',  desc: 'LLM planner that routes work to specialist agents', main: true, w: [0.525, 0.42], n: [0.50, 0.30] },
    { id: 'retrieval', label: 'Retrieval',     desc: 'Searches knowledge bases and past conversations (RAG)',  w: [0.745, 0.12], n: [0.22, 0.54] },
    { id: 'llm',       label: 'LLM',           desc: 'Reasons and drafts the answer',                          w: [0.775, 0.42], n: [0.50, 0.66] },
    { id: 'tools',     label: 'Tools',         desc: 'Calls APIs and systems: billing, TV box, CRM',           w: [0.745, 0.70], n: [0.78, 0.54] },
    { id: 'insight',   label: 'Insight',       desc: 'Composes the reply and logs analytics for the business', w: [0.94, 0.42], n: [0.50, 0.90] }
  ];
  const EDGES = [
    ['user', 'asr'], ['asr', 'nlu'], ['nlu', 'orch'],
    ['orch', 'retrieval', 0.12], ['orch', 'llm'], ['orch', 'tools', -0.12],
    ['retrieval', 'insight', 0.12], ['llm', 'insight'], ['tools', 'insight', -0.12],
    ['retrieval', 'llm', 0.18],
    ['insight', 'user', 0, { w: [0.5, 1.42], n: [-0.25, 0.62] }] // the response loop
  ];
  const SCENARIOS = [
    { say: '“Why is my bill higher this month?”', intent: 'billing.explain', agents: ['retrieval', 'llm'],
      plan: 'fetch invoice history + draft explanation', reply: 'roaming charges explained · topic “billing” trending ↑' },
    { say: '“Switch my TV box to the sports package”', intent: 'tv.change_package', agents: ['tools', 'llm'],
      plan: 'call TV API + confirm in plain words', reply: 'package switched · confirmation sent' },
    { say: '“What are customers calling about this week?”', intent: 'analytics.summary', agents: ['retrieval', 'llm', 'tools'],
      plan: 'cluster 12k calls + summarise + chart', reply: 'top 3 drivers ranked · dashboard updated' },
    { say: '“My internet keeps dropping”', intent: 'support.connectivity', agents: ['tools', 'retrieval'],
      plan: 'run line diagnostics + match known incidents', reply: 'local outage found · ETA shared' }
  ];

  let W = 0, H = 0, layout = 'w', t0 = performance.now();
  const byId = {};
  NODES.forEach((n, i) => { byId[n.id] = n; n.phase = i * 1.7; n.ox = 0; n.oy = 0; n.x = 0; n.y = 0; });

  const gEdges = el('g', { class: 'ag-edges' });
  const gPk = el('g', { class: 'ag-packets' });
  const gNodes = el('g', { class: 'ag-nodes' });
  svg.append(gEdges, gPk, gNodes);

  function el(tag, attrs) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }

  const edges = EDGES.map(([a, b, curve = 0, ctrl = null]) => {
    const path = el('path', { class: 'ag-edge' + (ctrl ? ' ag-edge--loop' : '') });
    gEdges.append(path);
    return { a, b, curve, ctrl, path, busy: 0 };
  });
  const loopLabel = el('text', { class: 'ag-loop-label', 'text-anchor': 'middle' });
  loopLabel.textContent = 'response';
  gEdges.append(loopLabel);

  NODES.forEach(n => {
    const g = el('g', { class: 'ag-node' + (n.main ? ' ag-node--main' : ''), tabindex: '0', role: 'button', 'aria-label': n.label + ': ' + n.desc });
    const rect = el('rect', { rx: n.main ? 9 : 6 });
    const dot = el('circle', { r: n.main ? 4 : 3 });
    const txt = el('text', { 'dominant-baseline': 'central' });
    txt.textContent = n.label;
    g.append(rect, dot, txt);
    gNodes.append(g);
    Object.assign(n, { g, rect, dot, txt });
  });

  function sizeNodes() {
    NODES.forEach(n => {
      const tw = n.txt.getComputedTextLength() || n.label.length * 7;
      const padX = n.main ? 16 : 12, h = n.main ? 36 : 28, dotGap = 14;
      n.bw = tw + padX * 2 + dotGap; n.bh = h;
      n.rect.setAttribute('x', -n.bw / 2); n.rect.setAttribute('y', -h / 2);
      n.rect.setAttribute('width', n.bw); n.rect.setAttribute('height', h);
      n.dot.setAttribute('cx', -n.bw / 2 + padX + 3);
      n.txt.setAttribute('x', -n.bw / 2 + padX + dotGap);
    });
  }

  function resize() {
    W = svg.clientWidth || 600;
    layout = W >= 620 ? 'w' : 'n';
    H = layout === 'w' ? 300 : 380;
    svg.style.height = H + 'px';
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    NODES.forEach(n => { n.ox = 0; n.oy = 0; });
    sizeNodes();
  }

  // ---------- geometry ----------
  function ctrlPoint(e) {
    const A = byId[e.a], B = byId[e.b];
    if (e.ctrl) { const c = e.ctrl[layout]; return [c[0] * W, c[1] * H]; }
    const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
    const dx = B.x - A.x, dy = B.y - A.y;
    return [mx - dy * e.curve, my + dx * e.curve];
  }
  function pointAt(e, t, rev) {
    if (rev) t = 1 - t;
    const A = byId[e.a], B = byId[e.b], [cx, cy] = ctrlPoint(e), u = 1 - t;
    return [u * u * A.x + 2 * u * t * cx + t * t * B.x, u * u * A.y + 2 * u * t * cy + t * t * B.y];
  }
  function findEdge(a, b) {
    for (const e of edges) {
      if (e.a === a && e.b === b) return [e, false];
      if (e.a === b && e.b === a) return [e, true];
    }
    return [null, false];
  }

  // ---------- packets ----------
  const packets = [];
  function addPacket(a, b, opts) {
    const [e, rev] = findEdge(a, b);
    if (!e) return;
    const main = !!opts.main;
    const c = el('circle', { class: main ? 'ag-pk' : 'ag-pk ag-pk--ambient', r: main ? 3.6 : 2.2 });
    const halo = main ? el('circle', { class: 'ag-pk-halo', r: 9 }) : null;
    if (halo) gPk.append(halo);
    gPk.append(c);
    if (main) { e.busy++; e.path.classList.add('is-active'); }
    packets.push({ e, rev, c, halo, main, t: 0, dur: opts.dur, done: opts.done });
  }

  // ---------- log ----------
  function log(tag, text) {
    const line = document.createElement('div');
    line.className = 'ag-line';
    const k = document.createElement('span'); k.className = 'ag-k'; k.textContent = tag;
    const v = document.createElement('span'); v.className = 'ag-v';
    line.append(k, v);
    logEl.append(line);
    while (logEl.children.length > 3) logEl.firstElementChild.remove();
    [...logEl.children].forEach((c, i, all) => c.classList.toggle('is-old', i < all.length - 1));
    if (reduce) { v.textContent = text; return; }
    let i = 0;
    const tick = setInterval(() => { v.textContent = text.slice(0, ++i); if (i >= text.length) clearInterval(tick); }, 16);
  }

  // ---------- request runs ----------
  let si = 0, run = null, nextTimer = null, visible = true;
  function startRun() {
    clearTimeout(nextTimer);
    if (run) return;
    const sc = SCENARIOS[si++ % SCENARIOS.length];
    const names = sc.agents.map(a => byId[a].label).join(' + ');
    run = {
      sc,
      i: 0,
      steps: [
        { hops: [['user', 'asr']],                   tag: 'User',         text: sc.say },
        { hops: [['asr', 'nlu']],                    tag: 'ASR',          text: 'audio → text · 0.96 confidence' },
        { hops: [['nlu', 'orch']],                   tag: 'NLU',          text: 'intent: ' + sc.intent },
        { hops: sc.agents.map(a => ['orch', a]),     tag: 'Orchestrator', text: 'route to ' + names + ' · ' + sc.plan },
        { hops: sc.agents.map(a => [a, 'insight']),  tag: 'Agents',       text: names + ' → results returned' },
        { hops: [['insight', 'user']],               tag: 'Insight',      text: sc.reply }
      ]
    };
    step();
  }
  function step() {
    if (!run) return;
    if (run.i >= run.steps.length) { run = null; scheduleNext(); return; }
    const s = run.steps[run.i];
    log(s.tag, s.text);
    let left = s.hops.length;
    s.hops.forEach(([a, b]) => {
      const isLoop = a === 'insight' && b === 'user';
      addPacket(a, b, {
        main: true,
        dur: reduce ? 1 : (isLoop ? 1700 : 950),
        done: () => {
          heat(b);
          if (--left === 0) { run.i++; setTimeout(step, reduce ? 500 : 260); }
        }
      });
    });
    heat(s.hops[0][0]);
  }
  function scheduleNext() {
    clearTimeout(nextTimer);
    nextTimer = setTimeout(() => { if (visible && !document.hidden) startRun(); else scheduleNext(); }, reduce ? 4000 : 1800);
  }
  function heat(id) {
    const n = byId[id];
    n.g.classList.add('is-hot');
    clearTimeout(n.hotT);
    n.hotT = setTimeout(() => n.g.classList.remove('is-hot'), 650);
  }

  // ---------- interaction ----------
  let drag = null, hoverId = null;
  function showTip(n) {
    hoverId = n.id;
    tip.textContent = n.desc + (n.id === 'user' ? ' · click to send a request' : '');
    tip.hidden = false;
    placeTip();
    edges.forEach(e => e.path.classList.toggle('is-linked', e.a === n.id || e.b === n.id));
    NODES.forEach(m => m.g.classList.toggle('is-dim', m !== n && !edges.some(e => (e.a === n.id && e.b === m.id) || (e.b === n.id && e.a === m.id))));
  }
  function hideTip() {
    hoverId = null; tip.hidden = true;
    edges.forEach(e => e.path.classList.remove('is-linked'));
    NODES.forEach(m => m.g.classList.remove('is-dim'));
  }
  function placeTip() {
    if (!hoverId) return;
    const n = byId[hoverId];
    const left = Math.max(0, Math.min(W - tip.offsetWidth, n.x - tip.offsetWidth / 2));
    const below = n.y < H * 0.5;
    tip.style.left = left + 'px';
    tip.style.top = (below ? n.y + n.bh / 2 + 8 : n.y - n.bh / 2 - 8 - tip.offsetHeight) + 'px';
  }
  function svgPoint(ev) {
    const r = svg.getBoundingClientRect();
    return [ev.clientX - r.left, ev.clientY - r.top];
  }
  NODES.forEach(n => {
    n.g.addEventListener('pointerenter', () => { if (!drag) showTip(n); });
    n.g.addEventListener('pointerleave', () => { if (!drag) hideTip(); });
    n.g.addEventListener('focus', () => showTip(n));
    n.g.addEventListener('blur', hideTip);
    n.g.addEventListener('keydown', ev => {
      if ((ev.key === 'Enter' || ev.key === ' ') && n.id === 'user') { ev.preventDefault(); startRun(); }
    });
    n.g.addEventListener('pointerdown', ev => {
      ev.preventDefault();
      const [px, py] = svgPoint(ev);
      drag = { n, sx: px, sy: py, ox: n.ox, oy: n.oy, moved: false };
      n.g.setPointerCapture(ev.pointerId);
      n.g.classList.add('is-drag');
      showTip(n);
    });
    n.g.addEventListener('pointermove', ev => {
      if (!drag || drag.n !== n) return;
      const [px, py] = svgPoint(ev);
      const dx = px - drag.sx, dy = py - drag.sy;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      const [bx, by] = n[layout];
      n.ox = Math.max(-bx * W + n.bw / 2, Math.min(W - bx * W - n.bw / 2, drag.ox + dx));
      n.oy = Math.max(-by * H + n.bh / 2, Math.min(H - by * H - n.bh / 2, drag.oy + dy));
    });
    const end = ev => {
      if (!drag || drag.n !== n) return;
      const moved = drag.moved;
      drag = null;
      n.g.classList.remove('is-drag');
      if (ev.type === 'pointerup' && !moved && n.id === 'user') startRun();
      if (ev.pointerType !== 'mouse') setTimeout(hideTip, 1600);
    };
    n.g.addEventListener('pointerup', end);
    n.g.addEventListener('pointercancel', end);
  });
  btn.addEventListener('click', startRun);

  // ---------- render loop ----------
  let last = performance.now(), ambientT = 0, raf = 0;
  function frame(now) {
    const dt = Math.min(64, now - last); last = now;
    const time = (now - t0) / 1000;

    NODES.forEach(n => {
      const [bx, by] = n[layout];
      const fx = reduce || (drag && drag.n === n) ? 0 : Math.sin(time * 0.8 + n.phase) * 2.6;
      const fy = reduce || (drag && drag.n === n) ? 0 : Math.cos(time * 0.65 + n.phase * 1.3) * 2.2;
      n.x = bx * W + n.ox + fx;
      n.y = by * H + n.oy + fy;
      n.g.setAttribute('transform', `translate(${n.x.toFixed(1)},${n.y.toFixed(1)})`);
    });
    edges.forEach(e => {
      const A = byId[e.a], B = byId[e.b], [cx, cy] = ctrlPoint(e);
      e.path.setAttribute('d', `M${A.x.toFixed(1)},${A.y.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${B.x.toFixed(1)},${B.y.toFixed(1)}`);
      if (e.ctrl) {
        const [lx, ly] = pointAt(e, 0.5, false);
        loopLabel.setAttribute('x', lx.toFixed(1));
        loopLabel.setAttribute('y', (ly + (layout === 'w' ? 16 : 0)).toFixed(1));
        if (layout === 'n') { loopLabel.setAttribute('transform', `rotate(-90 ${lx.toFixed(1)} ${ly.toFixed(1)})`); loopLabel.setAttribute('dy', '-6'); }
        else { loopLabel.removeAttribute('transform'); loopLabel.removeAttribute('dy'); }
      }
    });

    if (!reduce) {
      ambientT += dt;
      if (ambientT > 520) {
        ambientT = 0;
        const e = edges[Math.floor(Math.random() * edges.length)];
        if (!e.ctrl) addPacket(...(Math.random() < 0.5 ? [e.a, e.b] : [e.b, e.a]), { dur: 2200 + Math.random() * 1400 });
      }
    }

    for (let i = packets.length - 1; i >= 0; i--) {
      const p = packets[i];
      p.t += dt / p.dur;
      const t = Math.min(1, p.t);
      const ease = p.main ? (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2) : t;
      const [x, y] = pointAt(p.e, ease, p.rev);
      p.c.setAttribute('cx', x.toFixed(1)); p.c.setAttribute('cy', y.toFixed(1));
      if (p.halo) { p.halo.setAttribute('cx', x.toFixed(1)); p.halo.setAttribute('cy', y.toFixed(1)); }
      if (!p.main) p.c.style.opacity = Math.sin(Math.PI * t) * 0.55;
      if (t >= 1) {
        p.c.remove(); if (p.halo) p.halo.remove();
        packets.splice(i, 1);
        if (p.main) { if (--p.e.busy <= 0) { p.e.busy = 0; p.e.path.classList.remove('is-active'); } }
        if (p.done) p.done();
      }
    }
    placeTip();
    raf = visible && !document.hidden ? requestAnimationFrame(frame) : 0;
  }
  function wake() { if (!raf && visible && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); } }

  const ro = new ResizeObserver(() => { const w = svg.clientWidth; if (w && Math.abs(w - W) > 1) resize(); });
  ro.observe(svg);
  const io = new IntersectionObserver(entries => { visible = entries[0].isIntersecting; wake(); });
  io.observe(root);
  document.addEventListener('visibilitychange', wake);

  resize();
  const go = () => { sizeNodes(); wake(); setTimeout(startRun, 700); };
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(go); else go();
})();
