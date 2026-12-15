/* Interactive LLM-agent system (simulated).
   User → Guardrails → Planner LLM → Retriever / Analyst / Tools (parallel) → Critic (may send back for revision) → User.
   A trace panel shows timed spans, the streamed answer and run totals. Visitors can ask their own question. */
(() => {
  const root = document.getElementById('agentGraph');
  if (!root) return;
  const $ = s => root.querySelector(s);
  const svg = $('svg'), tip = $('.ag-tip'), form = $('.ag-ask'), input = $('.ag-ask input'), sugg = $('.ag-sugg');
  const T = { q: $('.tr-q'), status: $('.tr-status'), spans: $('.tr-spans'), ans: $('.tr-ans'), foot: $('.tr-foot') };
  const NS = 'http://www.w3.org/2000/svg';
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Positions are fractions of the drawing area: w = wide layout, n = narrow layout.
  const NODES = [
    { id: 'user',      label: 'User',        desc: 'Asks by voice or chat',                                              w: [0.07, 0.5],  n: [0.18, 0.07] },
    { id: 'guard',     label: 'Guardrails',  desc: 'Masks personal data and checks policy before anything reaches a model', w: [0.235, 0.5], n: [0.64, 0.07] },
    { id: 'planner',   label: 'Planner LLM', desc: 'Understands the intent, splits it into tasks and picks the agents', main: true, w: [0.435, 0.5], n: [0.5, 0.31] },
    { id: 'retriever', label: 'Retriever',   desc: 'RAG over tariffs, help articles and past conversations',            w: [0.665, 0.2],  n: [0.22, 0.57] },
    { id: 'analyst',   label: 'Analyst',     desc: 'Writes SQL over conversation analytics',                             w: [0.685, 0.5],  n: [0.5, 0.66] },
    { id: 'tools',     label: 'Tools',       desc: 'Calls systems: billing, TV box, network diagnostics',               w: [0.665, 0.8],  n: [0.8, 0.57] },
    { id: 'critic',    label: 'Critic',      desc: 'Evaluates the draft: grounded, safe, on-intent. Sends it back if not', w: [0.9, 0.5], n: [0.5, 0.9] }
  ];
  const EDGES = [
    ['user', 'guard'], ['guard', 'planner'],
    ['planner', 'retriever', 0.1], ['planner', 'analyst'], ['planner', 'tools', -0.1],
    ['retriever', 'critic', 0.1], ['analyst', 'critic'], ['tools', 'critic', -0.1],
    ['retriever', 'analyst', 0.22],
    ['critic', 'user', 0, { w: [0.47, 1.36], n: [-0.3, 0.55] }] // response loop
  ];

  // Simulated scenarios. ms = simulated span duration shown in the trace.
  const SCENARIOS = [
    { key: 'billing', match: /bill|invoice|charge|cost|price|pay|roaming|expensive/i,
      say: 'Why is my bill higher this month?', intent: 'billing.explain',
      agents: [
        { id: 'retriever', span: 'retriever · tariffs', task: 'tariff + roaming rules', ret: 'docs ×4', ms: 520 },
        { id: 'tools', span: 'tools · billing API', task: 'invoice history', ret: 'invoice', ms: 310 }
      ],
      answer: 'Your bill went up by CHF 18.40 because of mobile data roaming in Italy on 3–5 November. Want me to add a travel data pack for your next trip?',
      tokens: 1284 },
    { key: 'analytics', match: /customer|calls?\b|trend|week|report|insight|analytic|topic|driver|complain/i,
      say: 'What are customers calling about this week?', intent: 'analytics.top_drivers',
      agents: [
        { id: 'analyst', span: 'analyst · SQL', task: 'cluster 12,480 calls', ret: '412 rows', ms: 880 },
        { id: 'retriever', span: 'retriever · notes', task: 'agent notes', ret: 'docs ×6', ms: 460 }
      ],
      retry: { agent: 'retriever', why: 'one claim has no source', span: 'retriever · retry', ret: '+2 sources', ms: 300 },
      answer: 'Top drivers this week: billing questions (31%), TV box setup (22%) and a network outage in the Bern region (14%). Billing is up 6 points, mostly roaming.',
      tokens: 2210 },
    { key: 'tv', match: /\btv\b|package|channel|sport|box|movie|stream/i,
      say: 'Switch my TV box to the sports package', intent: 'tv.change_package',
      agents: [
        { id: 'tools', span: 'tools · TV API', task: 'change package', ret: 'ok · 201', ms: 340 },
        { id: 'retriever', span: 'retriever · offers', task: 'package terms', ret: 'docs ×2', ms: 280 }
      ],
      answer: 'Done. The Sports package is active on your TV box from tonight, for CHF 9.90 per month, and you can cancel it monthly.',
      tokens: 960 },
    { key: 'network', match: /internet|wifi|wi-fi|slow|drop|outage|connection|offline|router|network/i,
      say: 'My internet keeps dropping', intent: 'support.connectivity',
      agents: [
        { id: 'tools', span: 'tools · line test', task: 'run diagnostics', ret: 'line ok', ms: 640 },
        { id: 'retriever', span: 'retriever · incidents', task: 'known incidents', ret: 'incident', ms: 380 }
      ],
      answer: 'Your line tests fine, but there is a planned maintenance in your area until 02:00. It should be stable after that; I can notify you by SMS when it is done.',
      tokens: 1102 }
  ];
  const GENERIC = {
    key: 'generic', intent: 'general.question',
    agents: [
      { id: 'retriever', span: 'retriever · search', task: 'find sources', ret: 'docs ×3', ms: 480 },
      { id: 'analyst', span: 'analyst · facts', task: 'check figures', ret: 'facts', ms: 420 }
    ],
    answer: 'In this simulation the planner sends a general question to the retriever and the analyst, and the critic checks the draft before it reaches you. In a real system each step is a model or service.',
    tokens: 1040
  };

  // ---------- SVG scaffolding ----------
  let W = 0, H = 0, layout = 'w';
  const t0 = performance.now();
  const byId = {};
  NODES.forEach((n, i) => { byId[n.id] = n; Object.assign(n, { phase: i * 1.7, ox: 0, oy: 0, x: 0, y: 0 }); });

  const el = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
  const gEdges = el('g'), gPk = el('g'), gNodes = el('g');
  svg.append(gEdges, gPk, gNodes);

  const edges = EDGES.map(([a, b, curve = 0, ctrl = null]) => {
    const path = el('path', { class: 'ag-edge' + (ctrl ? ' ag-edge--loop' : '') });
    gEdges.append(path);
    return { a, b, curve, ctrl, path, busy: 0 };
  });
  const loopLabel = el('text', { class: 'ag-loop-label', 'text-anchor': 'middle' });
  loopLabel.textContent = 'response';
  gEdges.append(loopLabel);

  NODES.forEach(n => {
    const g = el('g', { class: 'ag-node' + (n.main ? ' ag-node--main' : ''), tabindex: '0', 'aria-label': n.label + ': ' + n.desc });
    const ring = el('rect', { class: 'ag-ring', rx: n.main ? 12 : 9 });
    const rect = el('rect', { class: 'ag-box', rx: n.main ? 9 : 6 });
    const dot = el('circle', { r: n.main ? 4 : 3 });
    const txt = el('text', { 'dominant-baseline': 'central' });
    txt.textContent = n.label;
    g.append(ring, rect, dot, txt);
    gNodes.append(g);
    Object.assign(n, { g, ring, rect, dot, txt });
  });

  function sizeNodes() {
    NODES.forEach(n => {
      const tw = n.txt.getComputedTextLength() || n.label.length * 7;
      const padX = n.main ? 15 : 11, h = n.main ? 36 : 28, gap = 13;
      n.bw = tw + padX * 2 + gap; n.bh = h;
      Object.entries({ x: -n.bw / 2, y: -h / 2, width: n.bw, height: h }).forEach(([k, v]) => n.rect.setAttribute(k, v));
      Object.entries({ x: -n.bw / 2 - 4, y: -h / 2 - 4, width: n.bw + 8, height: h + 8 }).forEach(([k, v]) => n.ring.setAttribute(k, v));
      n.dot.setAttribute('cx', -n.bw / 2 + padX + 3);
      n.txt.setAttribute('x', -n.bw / 2 + padX + gap);
    });
  }

  function resize() {
    W = svg.clientWidth || 600;
    layout = W >= 540 ? 'w' : 'n';
    H = layout === 'w' ? 320 : 400;
    svg.style.height = H + 'px';
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    NODES.forEach(n => { n.ox = 0; n.oy = 0; });
    sizeNodes();
  }

  // ---------- geometry ----------
  function ctrlPoint(e) {
    const A = byId[e.a], B = byId[e.b];
    if (e.ctrl) { const c = e.ctrl[layout]; return [c[0] * W, c[1] * H]; }
    const dx = B.x - A.x, dy = B.y - A.y;
    return [(A.x + B.x) / 2 - dy * e.curve, (A.y + B.y) / 2 + dx * e.curve];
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
    if (!e) return null;
    let node;
    if (opts.label) {
      node = el('g', { class: 'ag-chip' + (opts.kind ? ' ag-chip--' + opts.kind : '') });
      const r = el('rect', { rx: 8, height: 16, y: -8 });
      const tx = el('text', { 'dominant-baseline': 'central', 'text-anchor': 'middle' });
      tx.textContent = opts.label;
      node.append(r, tx);
      gPk.append(node);
      const w = (tx.getComputedTextLength() || opts.label.length * 6) + 14;
      r.setAttribute('width', w); r.setAttribute('x', -w / 2);
      e.busy++; e.path.classList.add('is-active');
    } else {
      node = el('circle', { class: 'ag-pk', r: 2.2 });
      gPk.append(node);
    }
    const p = { e, rev, node, main: !!opts.label, t: 0, dur: opts.dur, done: opts.done, run: opts.run };
    packets.push(p);
    return p;
  }
  function clearMainPackets() {
    for (let i = packets.length - 1; i >= 0; i--) {
      if (packets[i].main) { packets[i].node.remove(); packets.splice(i, 1); }
    }
    edges.forEach(e => { e.busy = 0; e.path.classList.remove('is-active'); });
  }

  // ---------- trace panel ----------
  let total = 1;
  function resetTrace(text) {
    T.q.textContent = '“' + text + '”';
    T.spans.textContent = '';
    T.ans.textContent = '';
    T.ans.classList.remove('is-on');
    T.foot.textContent = 'running…';
    T.foot.classList.add('is-running');
    setStatus('', '');
  }
  function setStatus(tag, text, kind) {
    T.status.textContent = '';
    T.status.className = 'tr-status' + (kind ? ' is-' + kind : '');
    if (!tag) return;
    const k = document.createElement('span'); k.className = 'tr-k'; k.textContent = tag;
    const v = document.createElement('span'); v.className = 'tr-v';
    T.status.append(k, v);
    if (reduce) { v.textContent = text; return; }
    let i = 0;
    const tick = setInterval(() => { v.textContent = text.slice(0, ++i); if (i >= text.length) clearInterval(tick); }, 14);
  }
  function addSpan(name, start, ms, realMs, kind) {
    const row = document.createElement('div');
    row.className = 'sp' + (kind ? ' sp--' + kind : '');
    const n = document.createElement('span'); n.className = 'sp-n'; n.textContent = name;
    const track = document.createElement('span'); track.className = 'sp-track';
    const bar = document.createElement('i');
    bar.style.left = (start / total * 100) + '%';
    bar.style.width = '0%';
    bar.style.transitionDuration = (reduce ? 0 : realMs) + 'ms';
    track.append(bar);
    const t = document.createElement('span'); t.className = 'sp-ms'; t.textContent = '';
    row.append(n, track, t);
    T.spans.append(row);
    requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.width = Math.max(0.8, ms / total * 100) + '%'; }));
    later(() => { t.textContent = ms + ' ms'; }, reduce ? 0 : realMs);
  }

  // ---------- run engine ----------
  let runId = 0, timers = [], autoTimer = null, autoIdx = 0, lastUser = 0, visible = true;
  const later = (fn, ms) => { const t = setTimeout(fn, ms); timers.push(t); return t; };
  const sleep = (ms, id) => new Promise((res, rej) => later(() => (id === runId ? res() : rej('abort')), reduce ? Math.min(ms, 400) : ms));
  const proc = ms => 320 + Math.min(ms, 900) * 0.7;
  const hop = (a, b, label, id, kind, dur = 820) => new Promise(res => {
    addPacket(a, b, { label, kind, dur: reduce ? 1 : dur, run: id, done: () => { if (id === runId) { flash(b, kind); res(); } } });
  });
  function flash(id, kind) {
    const n = byId[id];
    n.g.classList.add(kind === 'fail' ? 'is-fail' : 'is-hot');
    clearTimeout(n.hotT);
    n.hotT = setTimeout(() => n.g.classList.remove('is-hot', 'is-fail'), 700);
  }
  function busy(ids, ms) {
    ids.forEach(id => {
      const n = byId[id];
      n.g.classList.add('is-busy');
      clearTimeout(n.busyT);
      n.busyT = setTimeout(() => n.g.classList.remove('is-busy'), ms);
    });
  }
  function abort() {
    runId++;
    timers.forEach(clearTimeout); timers = [];
    clearTimeout(autoTimer);
    clearMainPackets();
    NODES.forEach(n => n.g.classList.remove('is-busy', 'is-hot', 'is-fail'));
  }
  function route(text) {
    const sc = SCENARIOS.find(s => s.match.test(text));
    return sc ? sc : Object.assign({}, GENERIC, { say: text });
  }
  function agentNames(list) { return list.map(a => byId[a.id].label).join(' + '); }

  async function run(sc, text) {
    abort();
    const id = runId;
    const maxA = Math.max(...sc.agents.map(a => a.ms));
    const G = 40, P = 380, C = 220, S = 640;
    total = G + P + maxA + C + (sc.retry ? sc.retry.ms + C : 0) + S;
    resetTrace(text);
    let tSim = 0;
    try {
      await hop('user', 'guard', 'query', id);
      busy(['guard'], proc(G));
      addSpan('guardrails', tSim, G, proc(G));
      setStatus('Guardrails', 'personal data masked · policy check passed');
      await sleep(proc(G), id); tSim += G;

      await hop('guard', 'planner', 'masked', id);
      busy(['planner'], proc(P));
      addSpan('planner LLM', tSim, P, proc(P));
      setStatus('Planner', 'intent ' + sc.intent + ' → ' + agentNames(sc.agents));
      await sleep(proc(P), id); tSim += P;

      await Promise.all(sc.agents.map(a => hop('planner', a.id, 'task', id)));
      busy(sc.agents.map(a => a.id), proc(maxA));
      sc.agents.forEach(a => addSpan(a.span, tSim, a.ms, proc(a.ms)));
      setStatus('Agents', sc.agents.map(a => a.task).join(' · '));
      await sleep(proc(maxA), id); tSim += maxA;

      await Promise.all(sc.agents.map(a => hop(a.id, 'critic', a.ret, id)));
      busy(['critic'], proc(C));
      addSpan('critic · eval', tSim, C, proc(C), sc.retry ? 'fail' : '');
      setStatus('Critic', sc.retry ? 'checking draft…' : 'checking draft…');
      await sleep(proc(C), id); tSim += C;

      if (sc.retry) {
        const r = sc.retry;
        setStatus('Critic', '✗ ' + r.why + ' → send back for revision', 'fail');
        flash('critic', 'fail');
        await sleep(700, id);
        await hop('critic', r.agent, 'revise', id, 'fail');
        busy([r.agent], proc(r.ms));
        addSpan(r.span, tSim, r.ms, proc(r.ms));
        await sleep(proc(r.ms), id); tSim += r.ms;
        await hop(r.agent, 'critic', r.ret, id);
        busy(['critic'], proc(C));
        addSpan('critic · eval', tSim, C, proc(C));
        await sleep(proc(C), id); tSim += C;
      }
      setStatus('Critic', '✓ grounded · safe · on-intent', 'ok');

      const words = sc.answer.split(' ');
      const streamMs = reduce ? 0 : Math.max(1500, words.length * 55);
      addSpan('answer · stream', tSim, S, streamMs);
      T.ans.classList.add('is-on');
      const stream = hop('critic', 'user', 'answer', id, 'ok', reduce ? 1 : streamMs);
      if (reduce) T.ans.textContent = sc.answer;
      else words.forEach((w, i) => later(() => { if (id === runId) T.ans.textContent += (i ? ' ' : '') + w; }, i * (streamMs / words.length)));
      await stream;
      await sleep(250, id); tSim += S;

      T.foot.classList.remove('is-running');
      T.foot.textContent = (total / 1000).toFixed(2) + ' s · ' + sc.tokens.toLocaleString('en-US') + ' tokens · eval ✓' + (sc.retry ? ' after 1 revision' : '');
      setStatus('Done', 'answer delivered to the user', 'ok');
      scheduleAuto(Date.now() - lastUser < 20000 ? 14000 : 3800);
    } catch (e) { /* aborted by a newer run */ }
  }

  function scheduleAuto(ms) {
    clearTimeout(autoTimer);
    autoTimer = setTimeout(() => {
      if (!visible || document.hidden) return scheduleAuto(1500);
      const sc = SCENARIOS[autoIdx++ % SCENARIOS.length];
      run(sc, sc.say);
    }, ms);
  }

  // ---------- visitor input ----------
  SCENARIOS.forEach(sc => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'ag-chipbtn'; b.textContent = sc.say;
    b.addEventListener('click', () => { lastUser = Date.now(); input.value = ''; run(sc, sc.say); });
    sugg.append(b);
  });
  form.addEventListener('submit', ev => {
    ev.preventDefault();
    const text = input.value.trim().slice(0, 140);
    if (!text) { input.focus(); return; }
    lastUser = Date.now();
    run(route(text), text);
    input.value = '';
  });

  // ---------- hover, tooltips, dragging ----------
  let drag = null, hoverId = null;
  function showTip(n) {
    hoverId = n.id;
    tip.textContent = n.desc;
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
    tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, n.x - tip.offsetWidth / 2)) + 'px';
    tip.style.top = (n.y < H * 0.55 ? n.y + n.bh / 2 + 10 : n.y - n.bh / 2 - 10 - tip.offsetHeight) + 'px';
  }
  const svgPoint = ev => { const r = svg.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
  NODES.forEach(n => {
    n.g.addEventListener('pointerenter', () => { if (!drag) showTip(n); });
    n.g.addEventListener('pointerleave', () => { if (!drag) hideTip(); });
    n.g.addEventListener('focus', () => showTip(n));
    n.g.addEventListener('blur', hideTip);
    n.g.addEventListener('pointerdown', ev => {
      ev.preventDefault();
      const [px, py] = svgPoint(ev);
      drag = { n, sx: px, sy: py, ox: n.ox, oy: n.oy };
      n.g.setPointerCapture(ev.pointerId);
      n.g.classList.add('is-drag');
      showTip(n);
    });
    n.g.addEventListener('pointermove', ev => {
      if (!drag || drag.n !== n) return;
      const [px, py] = svgPoint(ev);
      const [bx, by] = n[layout];
      n.ox = Math.max(-bx * W + n.bw / 2, Math.min(W - bx * W - n.bw / 2, drag.ox + px - drag.sx));
      n.oy = Math.max(-by * H + n.bh / 2, Math.min(H - by * H - n.bh / 2, drag.oy + py - drag.sy));
    });
    const end = ev => {
      if (!drag || drag.n !== n) return;
      drag = null;
      n.g.classList.remove('is-drag');
      if (ev.pointerType !== 'mouse') setTimeout(hideTip, 1600);
    };
    n.g.addEventListener('pointerup', end);
    n.g.addEventListener('pointercancel', end);
  });

  // ---------- render loop ----------
  let last = performance.now(), ambientT = 0, raf = 0;
  function frame(now) {
    const dt = Math.min(64, now - last); last = now;
    const time = (now - t0) / 1000;
    NODES.forEach(n => {
      const [bx, by] = n[layout];
      const still = reduce || (drag && drag.n === n);
      n.x = bx * W + n.ox + (still ? 0 : Math.sin(time * 0.8 + n.phase) * 2.6);
      n.y = by * H + n.oy + (still ? 0 : Math.cos(time * 0.65 + n.phase * 1.3) * 2.2);
      n.g.setAttribute('transform', `translate(${n.x.toFixed(1)},${n.y.toFixed(1)})`);
    });
    edges.forEach(e => {
      const A = byId[e.a], B = byId[e.b], [cx, cy] = ctrlPoint(e);
      e.path.setAttribute('d', `M${A.x.toFixed(1)},${A.y.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${B.x.toFixed(1)},${B.y.toFixed(1)}`);
      if (e.ctrl) {
        const [lx, ly] = pointAt(e, 0.5, false);
        if (layout === 'w') { loopLabel.setAttribute('x', lx.toFixed(1)); loopLabel.setAttribute('y', (ly - 8).toFixed(1)); loopLabel.removeAttribute('transform'); }
        else { loopLabel.setAttribute('x', lx.toFixed(1)); loopLabel.setAttribute('y', (ly - 6).toFixed(1)); loopLabel.setAttribute('transform', `rotate(-90 ${lx.toFixed(1)} ${ly.toFixed(1)})`); }
      }
    });
    if (!reduce) {
      ambientT += dt;
      if (ambientT > 600) {
        ambientT = 0;
        const e = edges[Math.floor(Math.random() * edges.length)];
        if (!e.ctrl) addPacket(...(Math.random() < 0.5 ? [e.a, e.b] : [e.b, e.a]), { dur: 2400 + Math.random() * 1400 });
      }
    }
    for (let i = packets.length - 1; i >= 0; i--) {
      const p = packets[i];
      p.t += dt / p.dur;
      const t = Math.min(1, p.t);
      const k = p.main ? (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2) : t;
      const [x, y] = pointAt(p.e, k, p.rev);
      if (p.main) p.node.setAttribute('transform', `translate(${x.toFixed(1)},${y.toFixed(1)})`);
      else { p.node.setAttribute('cx', x.toFixed(1)); p.node.setAttribute('cy', y.toFixed(1)); p.node.style.opacity = Math.sin(Math.PI * t) * 0.5; }
      if (t >= 1) {
        p.node.remove();
        packets.splice(i, 1);
        if (p.main && --p.e.busy <= 0) { p.e.busy = 0; p.e.path.classList.remove('is-active'); }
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
  const go = () => { sizeNodes(); wake(); scheduleAuto(600); };
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(go); else go();
})();
