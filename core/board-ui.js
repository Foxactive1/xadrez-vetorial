import { FILES, PVAL } from './chess-core.js';

export const UNICODE = {
  wK: '♔', wQ: '♕', wR: '♖', wB: '♗', wN: '♘', wP: '♙',
  bK: '♚', bQ: '♛', bR: '♜', bB: '♝', bN: '♞', bP: '♟'
};

let pieceSvgSerial = 0;

export function createAudioSynth() {
  let enabled = true;
  let ctx = null;
  const play = (type) => {
    if (!enabled) return;
    try {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      const now = ctx.currentTime;
      const spec = {
        move: ['triangle', 320, 140, 0.16, 0.08],
        capture: ['square', 190, 75, 0.18, 0.13],
        check: ['sine', 660, 440, 0.2, 0.2],
        mate: ['triangle', 523, 784, 0.22, 0.55]
      }[type];
      if (!spec) return;
      osc.type = spec[0];
      osc.frequency.setValueAtTime(spec[1], now);
      osc.frequency.exponentialRampToValueAtTime(spec[2], now + spec[4] * 0.9);
      gain.gain.setValueAtTime(spec[3], now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + spec[4]);
      osc.start(now); osc.stop(now + spec[4]);
    } catch {}
  };
  return { play, toggle: () => (enabled = !enabled), isEnabled: () => enabled };
}

function svgClassical(type, fill, stroke, accent, sw) {
  const g = {
    K: `<path d="M22.5 11.63V6M20 8h5"/><path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5"/><path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z"/><path d="M11.5 30c5.5-3 15.5-3 21 0M11.5 33.5c5.5-3 15.5-3 21 0M11.5 37c5.5-3 15.5-3 21 0" fill="none"/>`,
    Q: `<circle cx="6" cy="12" r="2.2"/><circle cx="14" cy="9" r="2.2"/><circle cx="22.5" cy="8" r="2.2"/><circle cx="31" cy="9" r="2.2"/><circle cx="39" cy="12" r="2.2"/><path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z"/><path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z"/>`,
    R: `<path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5"/><path d="M34 14l-3 3H14l-3-3M31 17v12.5H14V17"/><path d="M31 29.5l1.5 2.5h-20l1.5-2.5M11 14h23" fill="${accent}"/>`,
    B: `<path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.35.49-2.32.47-3-.5 1.35-1.94 3-2 3-2z"/><path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z"/><circle cx="22.5" cy="8" r="2.5"/><path d="M17.5 26h10M15 30h15m-7.5-14.5v5M20 18h5" fill="none"/>`,
    N: `<path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21"/><path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3"/><circle cx="15" cy="15.5" r="1.1" fill="${stroke}"/>`,
    P: `<path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z"/>`
  };
  return `<svg viewBox="0 0 45 45"><g fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${g[type]}</g></svg>`;
}

function svgMinimal(type, fill, stroke) {
  const g = {
    K: `<rect x="19" y="5" width="7" height="10" rx="1.5"/><rect x="15" y="9" width="15" height="4" rx="1.5"/><path d="M12 38l3-19h15l3 19z"/><rect x="9" y="36" width="27" height="5" rx="2"/>`,
    Q: `<circle cx="22.5" cy="8" r="3"/><circle cx="11" cy="13" r="2.5"/><circle cx="34" cy="13" r="2.5"/><path d="M10 36l2-20 10.5 9L33 16l2 20z"/><rect x="9" y="36" width="27" height="5" rx="2"/>`,
    R: `<path d="M11 10h23v7l-3 3v16h3v5H11v-5h3V20l-3-3z"/>`,
    B: `<circle cx="22.5" cy="9" r="3"/><ellipse cx="22.5" cy="21" rx="8.5" ry="11"/><rect x="11" y="35" width="23" height="6" rx="2.5"/>`,
    N: `<path d="M14 36V19l9-11 10 6-6 9 6 13z"/><rect x="11" y="36" width="23" height="5" rx="2"/>`,
    P: `<circle cx="22.5" cy="14" r="6.5"/><path d="M14 36c0-8 4-13 8.5-13s8.5 5 8.5 13z"/><rect x="11" y="36" width="23" height="5" rx="2"/>`
  };
  return `<svg viewBox="0 0 45 45"><g fill="${fill}" stroke="${stroke}" stroke-width="2.2" stroke-linejoin="round">${g[type]}</g></svg>`;
}

export function getPieceSVG(code, style = 'staunton') {
  const w = code[0] === 'w', t = code[1];
  const finishes = {
    ivory: [['#fffdf1','#e7d6ae','#ae8b57','#60472e'],['#796353','#302820','#171411','#f0d8ae']],
    obsidian: [['#ffffff','#d7e2ef','#8294a9','#344356'],['#69758b','#202839','#080d18','#aabbd1']],
    bronze: [['#fff0c5','#d99b62','#965529','#5b341e'],['#b87c56','#70432d','#3b2119','#f1c18b']],
    sapphire: [['#effaff','#a9d8ff','#5a9bc7','#245176'],['#5079c2','#233f83','#101d45','#b9d9ff']]
  };
  if (finishes[style]) {
    const a = finishes[style][w ? 0 : 1], id = 'pieceGrad' + (++pieceSvgSerial);
    return svgClassical(t, `url(#${id})`, a[3], a[2], 1.65).replace(
      '<g ',
      `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0.85" y2="1"><stop offset="0%" stop-color="${a[0]}"/><stop offset="48%" stop-color="${a[1]}"/><stop offset="100%" stop-color="${a[2]}"/></linearGradient></defs><g `
    );
  }
  if (['gold', 'ice', 'neon', 'mono'].includes(style)) {
    const p = { gold: ['#ffe39a','#70400e','#a66c12','#fff1bb'], ice: ['#e0faff','#24728c','#22546d','#b7efff'], neon: ['#b7ffeb','#087d70','#34235c','#e98aff'], mono: ['#ffffff','#333333','#222222','#dddddd'] }[style];
    return svgClassical(t, w ? p[0] : p[2], w ? p[1] : p[3], w ? p[0] : p[2], 2.1);
  }
  if (style === 'outline') return svgClassical(t, w ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.55)', w ? '#f8fafc' : '#38bdf8', 'transparent', 2.7);
  if (style === 'minimal') return svgMinimal(t, w ? '#f8fafc' : '#1e293b', w ? '#334155' : '#cbd5e1');
  return svgClassical(t, w ? '#ffffff' : '#1e293b', w ? '#1e293b' : '#f1f5f9', w ? '#e2e8f0' : '#475569', 1.8);
}

// Pontos da seta em coordenadas visuais (casa = 100 unidades): a ponta
// para antes do centro da casa de destino para nao cobrir a peca.
export function arrowEndpoints(fromVis, toVis, pullback = 38) {
  const x1 = fromVis.vc * 100 + 50, y1 = fromVis.vr * 100 + 50;
  const tx = toVis.vc * 100 + 50, ty = toVis.vr * 100 + 50;
  const dx = tx - x1, dy = ty - y1;
  const len = Math.hypot(dx, dy) || 1;
  const back = Math.min(pullback, Math.max(0, len - 20));
  return { x1, y1, x2: tx - (dx / len) * back, y2: ty - (dy / len) * back, tx, ty };
}

export function createBoardRenderer({ stage, grid, piecesLayer, arrowLayer, fxLayer, onSquareClick }) {
  const rcVis = (r, c, flipped) => (flipped ? { vr: 7 - r, vc: 7 - c } : { vr: r, vc: c });

  function renderGrid(engine, state) {
    grid.innerHTML = '';
    const chk = engine.inCheck(engine.turn) ? engine.findKing(engine.turn) : null;
    for (let vr = 0; vr < 8; vr++) for (let vc = 0; vc < 8; vc++) {
      const r = state.flipped ? 7 - vr : vr, c = state.flipped ? 7 - vc : vc;
      const sq = document.createElement('div');
      sq.className = `sq ${(r + c) % 2 === 0 ? 'light' : 'dark'}`;
      if (state.selected && state.selected.r === r && state.selected.c === c) sq.classList.add('selected');
      if (state.lastMove && ((state.lastMove.from.r === r && state.lastMove.from.c === c) || (state.lastMove.to.r === r && state.lastMove.to.c === c))) sq.classList.add('last-move');
      if (chk && chk.r === r && chk.c === c) sq.classList.add('in-check');
      if (state.hintSq) {
        if (state.hintSq.from.r === r && state.hintSq.from.c === c) sq.classList.add('hint-from');
        if (state.hintSq.to.r === r && state.hintSq.to.c === c) sq.classList.add('hint-to');
      }
      if (vc === 0) { const s = document.createElement('span'); s.className = 'coord-rank'; s.textContent = 8 - r; sq.appendChild(s); }
      if (vr === 7) { const s = document.createElement('span'); s.className = 'coord-file'; s.textContent = FILES[c]; sq.appendChild(s); }
      const lm = state.legalSel.find(m => m.to.r === r && m.to.c === c);
      if (lm) { const d = document.createElement('div'); d.className = lm.cap ? 'capture-ring' : 'move-dot'; sq.appendChild(d); }
      sq.addEventListener('click', () => onSquareClick(r, c));
      grid.appendChild(sq);
    }
  }

  function renderPieces(engine, state, animMove = null) {
    stage.classList.toggle('no-anim', state.animMs === 0);
    piecesLayer.innerHTML = '';
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const p = engine.board[r][c]; if (!p) continue;
      const el = document.createElement('div');
      el.className = 'piece-sprite' + (state.selected && state.selected.r === r && state.selected.c === c ? ' selected-piece' : '');
      el.innerHTML = getPieceSVG(p, state.pieceStyle);
      const { vr, vc } = rcVis(r, c, state.flipped);
      if (animMove && animMove.to.r === r && animMove.to.c === c && state.animMs > 0) {
        const f = rcVis(animMove.from.r, animMove.from.c, state.flipped);
        el.style.transform = `translate(${f.vc * 100}%, ${f.vr * 100}%)`;
        piecesLayer.appendChild(el);
        requestAnimationFrame(() => requestAnimationFrame(() => { el.style.transform = `translate(${vc * 100}%, ${vr * 100}%)`; }));
      } else {
        el.style.transform = `translate(${vc * 100}%, ${vr * 100}%)`;
        piecesLayer.appendChild(el);
      }
    }
  }

  function renderArrow(from, to, flipped, showArrows, color = 'rgba(245,158,11,0.55)') {
    arrowLayer.innerHTML = '';
    if (!showArrows || !from || !to) return;
    const fv = rcVis(from.r, from.c, flipped), tv = rcVis(to.r, to.c, flipped);
    const { x1, y1, x2, y2 } = arrowEndpoints(fv, tv);
    arrowLayer.innerHTML = `<defs><marker id="arr" markerWidth="3.2" markerHeight="3.2" refX="2.4" refY="1.6" orient="auto"><polygon points="0 0,3.2 1.6,0 3.2" fill="${color}" fill-opacity="0.85"/></marker></defs><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-opacity="0.85" stroke-width="10" stroke-linecap="round" marker-end="url(#arr)"/>`;
  }

  function burstFX(r, c, flipped, showFx) {
    if (!showFx) return;
    const { vr, vc } = rcVis(r, c, flipped);
    const b = document.createElement('div');
    b.className = 'capture-burst';
    b.style.left = `${vc * 12.5}%`; b.style.top = `${vr * 12.5}%`;
    b.innerHTML = `<svg viewBox="0 0 100 100" class="w-full h-full"><circle cx="50" cy="50" r="38" fill="none" stroke="#f59e0b" stroke-width="8" stroke-dasharray="14 10"/></svg>`;
    fxLayer.appendChild(b);
    setTimeout(() => b.remove(), 520);
  }

  function renderMaterial(engine, flipped, els) {
    const init = { P: 8, N: 2, B: 2, R: 2, Q: 1 }, cnt = { w: { P: 0, N: 0, B: 0, R: 0, Q: 0 }, b: { P: 0, N: 0, B: 0, R: 0, Q: 0 } };
    let wm = 0, bm = 0;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const p = engine.board[r][c];
      if (p && p[1] !== 'K') { cnt[p[0]][p[1]]++; if (p[0] === 'w') wm += PVAL[p[1]]; else bm += PVAL[p[1]]; }
    }
    const wc = [], bc = [];
    for (const t of ['Q', 'R', 'B', 'N', 'P']) {
      for (let i = 0; i < init[t] - cnt.b[t]; i++) wc.push(UNICODE['b' + t]);
      for (let i = 0; i < init[t] - cnt.w[t]; i++) bc.push(UNICODE['w' + t]);
    }
    const diff = Math.round((wm - bm) / 100);
    const top = flipped ? 'w' : 'b', bot = flipped ? 'b' : 'w';
    els.topName.textContent = top === 'w' ? 'Brancas' : 'Pretas';
    els.botName.textContent = bot === 'w' ? 'Brancas' : 'Pretas';
    els.topCaptured.textContent = (top === 'w' ? wc : bc).join('');
    els.botCaptured.textContent = (bot === 'w' ? wc : bc).join('');
    els.topAdv.textContent = (top === 'w' && diff > 0) ? `+${diff}` : (top === 'b' && diff < 0) ? `+${-diff}` : '';
    els.botAdv.textContent = (bot === 'w' && diff > 0) ? `+${diff}` : (bot === 'b' && diff < 0) ? `+${-diff}` : '';
  }

  return { renderGrid, renderPieces, renderArrow, burstFX, renderMaterial };
}
