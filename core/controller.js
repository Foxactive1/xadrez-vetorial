import { ChessEngine, START_FEN, evalEng, bestAIMove, OPENINGS, PUZZLES, random960 } from './chess-core.js';
import { createAudioSynth, getPieceSVG, createBoardRenderer } from './board-ui.js';

const safeStorage = {
  read(key, fallback) {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
  },
  write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
  }
};

const BOT_PROFILES = {
  lucas: { name: 'Lucas "O Apressado"', tier: 'Iniciante', quote: '"Bora! Prometo não entregar a Dama logo no início…"', level: 1, style: 'attack', elo: 420 },
  sofia: { name: 'Sofia', tier: 'Iniciante', quote: '"Calma, eu protejo o rei antes de atacar."', level: 1, style: 'defense', elo: 480 },
  custom: { name: 'IA Elo', tier: 'Personalizado', quote: '"Ajustada para o seu ritmo de treino."', level: 3, style: 'balanced', elo: 1200 }
};

function fmtClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function eloToLevel(elo) {
  if (elo < 700) return 1;
  if (elo < 1100) return 2;
  if (elo < 1500) return 3;
  if (elo < 1900) return 4;
  return 5;
}

export function initChessApp() {
  const audio = createAudioSynth();
  const stage = document.getElementById('board-stage');
  const grid = document.getElementById('board-grid');
  const piecesLayer = document.getElementById('pieces-layer');
  const arrowLayer = document.getElementById('arrow-layer');
  const fxLayer = document.getElementById('fx-layer');
  const banner = document.getElementById('status-banner');
  const promoModal = document.getElementById('promo-modal');
  const promoOptions = document.getElementById('promo-options');

  const state = {
    engine: new ChessEngine(START_FEN),
    viewPly: 0,
    gameMode: 'hvh',
    flipped: false,
    animMs: 280,
    showArrows: true,
    showFx: true,
    pieceStyle: 'staunton',
    boardTheme: 'emerald',
    selected: null,
    legalSel: [],
    lastMove: null,
    hintSq: null,
    aiBusy: false,
    aiTimer: null,
    botId: 'lucas',
    customElo: 1200,
    freeTool: 'move',
    clockOn: true,
    clocks: { w: 300, b: 300 },
    baseSeconds: 300,
    incrementSeconds: 0,
    clockStarted: false,
    flagWinner: null,
    paused: false,
    avaPaused: false,
    recorded: false,
    pendingPromo: null,
    openingIdx: 0,
    openingFilter: '',
    openingTimer: null,
    puzzleCat: 'm1',
    puzzleIdx: 0,
    online: {
      socket: null,
      connected: false,
      roomCode: '',
      token: '',
      color: null,
      lastServerClocks: null,
      lastServerTime: 0,
      result: null
    }
  };

  function toast(msg) {
    const box = document.getElementById('toast-container');
    if (!box) return;
    const el = document.createElement('div');
    el.className = 'px-4 py-2 rounded-xl text-xs font-bold bg-slate-900 text-white border border-slate-700 shadow-lg';
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }

  function getHumanColor() {
    const aiColor = document.getElementById('ai-color')?.value || 'w';
    return aiColor === 'b' ? 'b' : 'w';
  }

  function currentEngineForView() {
    if (state.viewPly === state.engine.history.length) return state.engine;
    const e = new ChessEngine(state.engine.snapshots[state.viewPly] || START_FEN);
    return e;
  }

  function recordProfile8(profileHelpers) {
    if (!profileHelpers) return;
    const { readGames, writeGames, renderProfile8 } = profileHelpers;
    if (!state.engine.history.length) { state.recorded = false; return; }
    if (state.recorded || !['hva', 'tournament', 'online'].includes(state.gameMode)) return;
    const st = state.engine.status();
    const onlineEnd = state.gameMode === 'online' && state.online.result;
    if (!state.flagWinner && !onlineEnd && !['mate', 'stale', 'draw'].includes(st.state)) return;
    const winner = state.flagWinner || (onlineEnd ? state.online.result.winner : st.winner);
    const color = state.gameMode === 'online' ? state.online.color : getHumanColor();
    const result = onlineEnd?.status === 'draw' || st.state === 'draw' || st.state === 'stale'
      ? 'Empate'
      : winner ? (color ? (winner === color ? 'Vitória' : 'Derrota') : 'Finalizada') : 'Empate';
    const entry = {
      date: new Date().toLocaleString('pt-BR'),
      mode: state.gameMode === 'online' ? 'Online' : state.gameMode === 'tournament' ? 'Campeonato' : 'Contra IA',
      result,
      moves: state.engine.history.length,
      fen: state.engine.snapshots[0]
    };
    const next = [...readGames(), entry].slice(-500);
    if (writeGames(next)) { state.recorded = true; renderProfile8?.(); }
  }

  function clearAITimer() {
    if (state.aiTimer) { clearTimeout(state.aiTimer); state.aiTimer = null; }
    state.aiBusy = false;
  }

  function stopOpeningDemo() {
    if (state.openingTimer) { clearInterval(state.openingTimer); state.openingTimer = null; }
  }

  function resetClocks(base = state.baseSeconds, inc = state.incrementSeconds) {
    state.baseSeconds = base;
    state.incrementSeconds = inc;
    state.clocks = { w: base, b: base };
    state.clockStarted = false;
    state.flagWinner = null;
    state.paused = false;
    state.recorded = false;
    updateClockUI();
  }

  function updateClockUI() {
    const topColor = state.flipped ? 'w' : 'b';
    const botColor = state.flipped ? 'b' : 'w';
    const topEl = document.getElementById('top-clock');
    const botEl = document.getElementById('bot-clock');
    let wClock = state.clocks.w, bClock = state.clocks.b;

    if (state.gameMode === 'online' && state.online.lastServerClocks) {
      const o = state.online;
      wClock = o.lastServerClocks.w ?? wClock;
      bClock = o.lastServerClocks.b ?? bClock;
      if (!o.result && o.lastServerTime) {
        const elapsed = Math.max(0, (Date.now() / 1000) - o.lastServerTime);
        const turn = state.engine.turn;
        if (turn === 'w') wClock = Math.max(0, wClock - elapsed);
        else bClock = Math.max(0, bClock - elapsed);
      }
    }

    if (topEl) {
      const val = topColor === 'w' ? wClock : bClock;
      topEl.textContent = fmtClock(val);
      topEl.classList.toggle('clock-active', !state.paused && state.engine.turn === topColor && !state.flagWinner);
      topEl.classList.toggle('clock-low', val <= 20);
    }
    if (botEl) {
      const val = botColor === 'w' ? wClock : bClock;
      botEl.textContent = fmtClock(val);
      botEl.classList.toggle('clock-active', !state.paused && state.engine.turn === botColor && !state.flagWinner);
      botEl.classList.toggle('clock-low', val <= 20);
    }
  }

  function renderEvalBar() {
    const showEval = document.getElementById('show-eval')?.checked ?? true;
    const panel = document.getElementById('eval-panel');
    if (panel) panel.hidden = !showEval;
    if (!showEval) return;
    const cp = evalEng(currentEngineForView());
    const pawns = cp / 100;
    const pct = Math.max(4, Math.min(96, 50 + Math.tanh(pawns / 4.5) * 46));
    const scoreEl = document.getElementById('eval-score');
    const fillEl = document.getElementById('eval-fill');
    if (scoreEl) scoreEl.textContent = (pawns >= 0 ? '+' : '') + pawns.toFixed(2);
    if (fillEl) fillEl.style.width = `${pct}%`;
  }

  function renderHistory() {
    const list = document.getElementById('san-list');
    if (!list) return;
    const hist = state.engine.history;
    if (!hist.length) {
      list.innerHTML = '<span class="col-span-2 text-center text-slate-400 py-6">Nenhum lance realizado ainda.</span>';
      return;
    }
    const rows = [];
    for (let i = 0; i < hist.length; i += 2) {
      const num = Math.floor(i / 2) + 1;
      const wSan = hist[i]?.san || '';
      const bSan = hist[i + 1]?.san || '';
      const wCls = state.viewPly === i + 1 ? 'bg-emerald-500/20 text-emerald-500 font-bold' : '';
      const bCls = state.viewPly === i + 2 ? 'bg-emerald-500/20 text-emerald-500 font-bold' : '';
      rows.push(`<div class="px-1.5 py-0.5 rounded ${wCls}">${num}. ${wSan}</div><div class="px-1.5 py-0.5 rounded ${bCls}">${bSan}</div>`);
    }
    list.innerHTML = rows.join('');
  }

  function buildPGN() {
    const hist = state.engine.history;
    const lines = [];
    for (let i = 0; i < hist.length; i += 2) {
      const num = Math.floor(i / 2) + 1;
      lines.push(`${num}. ${hist[i].san}${hist[i + 1] ? ' ' + hist[i + 1].san : ''}`);
    }
    return `[Event "Xadrez Vetorial 9.1"]\n[FEN "${state.engine.snapshots[0]}"]\n\n${lines.join(' ')}`.trim();
  }

  // Fullscreen seguro
  const displayBtn = document.getElementById('display-mode');
  if (displayBtn) {
    const syncFs = () => {
      displayBtn.textContent = (document.fullscreenElement || document.webkitFullscreenElement) ? 'Sair da tela cheia' : 'Tela cheia';
    };
    displayBtn.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement || document.webkitFullscreenElement) {
          await (document.exitFullscreen || document.webkitExitFullscreen)?.call(document);
        } else {
          const enter = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen;
          if (enter) await enter.call(document.documentElement);
          else displayBtn.textContent = 'Tela cheia indisponível';
        }
      } catch { displayBtn.textContent = 'Tela cheia indisponível'; }
    });
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
  }

  const renderer = createBoardRenderer({
    stage, grid, piecesLayer, arrowLayer, fxLayer,
    onSquareClick: (r, c) => handleSquareClick(r, c)
  });

  function commitMove(cand) {
    if (!cand) return;
    if (state.gameMode === 'online') {
      const o = state.online;
      if (!o.socket || !o.connected || !o.roomCode) { toast('Conecte-se a uma sala online primeiro.'); return; }
      if (o.color !== state.engine.turn) { toast('Aguarde a sua vez na sala.'); return; }
      const uci = state.engine.moveToUci(cand);
      o.socket.emit('play_move', { room_code: o.roomCode, uci }, (res) => {
        if (res && res.ok === false) toast(res.error || 'Lance rejeitado pelo servidor.');
      });
      state.selected = null; state.legalSel = []; state.hintSq = null;
      renderAll();
      return;
    }

    const prevTurn = state.engine.turn;
    state.engine.move(cand);
    state.viewPly = state.engine.history.length;
    state.lastMove = cand;
    state.selected = null;
    state.legalSel = [];
    state.hintSq = null;

    if (state.clockOn && state.gameMode !== 'free') {
      if (state.clockStarted) state.clocks[prevTurn] += state.incrementSeconds;
      state.clockStarted = true;
    }

    const st = state.engine.status();
    if (st.state === 'mate') audio.play('mate');
    else if (st.state === 'check') audio.play('check');
    else if (cand.cap) { renderer.burstFX(cand.to.r, cand.to.c, state.flipped, state.showFx); audio.play('capture'); }
    else audio.play('move');

    if (state.gameMode === 'hvh' && document.getElementById('chk-autoflip')?.checked && st.state !== 'mate') {
      state.flipped = state.engine.turn === 'b';
    }

    renderAll(cand);
    scheduleAIMoveIfNeeded();
  }

  function openPromotionModal(movesForTarget, onPick) {
    if (!promoModal || !promoOptions) { onPick(movesForTarget[0]); return; }
    const turn = state.engine.turn;
    const order = ['Q', 'R', 'B', 'N'];
    promoOptions.innerHTML = '';
    for (const code of order) {
      const m = movesForTarget.find(x => x.promo === code);
      if (!m) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'p-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-emerald-500/20 border border-slate-300 dark:border-slate-700 flex items-center justify-center';
      btn.innerHTML = getPieceSVG(turn + code, state.pieceStyle);
      btn.addEventListener('click', () => {
        promoModal.classList.add('hidden');
        promoModal.classList.remove('flex');
        state.pendingPromo = null;
        onPick(m);
      });
      promoOptions.appendChild(btn);
    }
    state.pendingPromo = movesForTarget;
    promoModal.classList.remove('hidden');
    promoModal.classList.add('flex');
  }

  function handleSquareClick(r, c) {
    if (state.gameMode === 'free') {
      const tool = state.freeTool;
      if (tool === 'erase') {
        state.engine.board[r][c] = null;
        state.engine.snapshots = [state.engine.toFen()];
        state.engine.history = [];
        state.viewPly = 0;
        renderAll();
        return;
      }
      if (tool !== 'move') {
        state.engine.board[r][c] = tool;
        state.engine.snapshots = [state.engine.toFen()];
        state.engine.history = [];
        state.viewPly = 0;
        renderAll();
        return;
      }
    }

    if (state.viewPly !== state.engine.history.length || state.aiBusy || state.paused || state.gameMode === 'ava') return;
    if (state.flagWinner || state.engine.status().state === 'mate') return;

    if (state.gameMode === 'online' && state.online.color && state.engine.turn !== state.online.color) {
      return;
    }

    const p = state.engine.board[r][c];
    const matches = state.legalSel.filter(m => m.to.r === r && (m.to.c === c || (m.castle && m.rookFile === c)));
    if (matches.length) {
      if (matches.some(m => m.promo)) {
        openPromotionModal(matches, (picked) => commitMove(picked));
      } else {
        commitMove(matches[0]);
      }
      return;
    }

    if (p && p[0] === state.engine.turn) {
      state.selected = { r, c };
      state.legalSel = state.engine.legalMoves(state.engine.turn).filter(m => m.from.r === r && m.from.c === c);
    } else {
      state.selected = null;
      state.legalSel = [];
    }
    renderAll();
  }

  function scheduleAIMoveIfNeeded() {
    clearAITimer();
    if (state.paused || state.flagWinner) return;
    const st = state.engine.status();
    if (st.state === 'mate' || st.state === 'stale' || st.state === 'draw') return;

    if (state.gameMode === 'hva') {
      const human = getHumanColor();
      if (state.engine.turn === human) return;
      const profile = BOT_PROFILES[state.botId] || BOT_PROFILES.custom;
      const depth = state.botId === 'custom'
        ? eloToLevel(state.customElo)
        : Number(document.getElementById('ai-level')?.value || profile.level);
      const timeBudgetMs = Number(document.getElementById('ai-time')?.value || 750);
      const style = document.getElementById('ai-style')?.value || profile.style;
      state.aiBusy = true;
      state.aiTimer = setTimeout(() => {
        const move = bestAIMove(state.engine, depth, { timeBudgetMs, style });
        state.aiBusy = false;
        if (move) commitMove(move);
      }, 120);
    } else if (state.gameMode === 'ava' && !state.avaPaused) {
      const isW = state.engine.turn === 'w';
      const depth = Number(document.getElementById(isW ? 'ava-w-level' : 'ava-b-level')?.value || 2);
      const style = document.getElementById(isW ? 'ava-w-style' : 'ava-b-style')?.value || 'balanced';
      const delay = Number(document.getElementById('ava-delay')?.value || 650);
      state.aiBusy = true;
      state.aiTimer = setTimeout(() => {
        const move = bestAIMove(state.engine, depth, { timeBudgetMs: Math.min(900, delay), style });
        state.aiBusy = false;
        if (move) commitMove(move);
      }, delay);
    }
  }

  function renderAll(animMove = null) {
    const viewEng = currentEngineForView();
    renderer.renderGrid(viewEng, state);
    renderer.renderPieces(viewEng, state, animMove);

    if (state.hintSq) renderer.renderArrow(state.hintSq.from, state.hintSq.to, state.flipped, state.showArrows, 'rgba(16,185,129,0.85)');
    else if (state.lastMove) renderer.renderArrow(state.lastMove.from, state.lastMove.to, state.flipped, state.showArrows);
    else arrowLayer.innerHTML = '';

    const matEls = {
      topName: document.getElementById('top-name'),
      botName: document.getElementById('bot-name'),
      topCaptured: document.getElementById('top-captured'),
      botCaptured: document.getElementById('bot-captured'),
      topAdv: document.getElementById('top-adv'),
      botAdv: document.getElementById('bot-adv')
    };
    if (matEls.topName) renderer.renderMaterial(viewEng, state.flipped, matEls);

    if (banner) {
      const st = state.engine.status();
      if (state.flagWinner) {
        banner.textContent = `Tempo esgotado! Vitória das ${state.flagWinner === 'w' ? 'Brancas' : 'Pretas'}`;
      } else if (state.gameMode === 'online' && state.online.result) {
        const r = state.online.result;
        banner.textContent = r.status === 'draw'
          ? `Empate (${r.reason || 'acordo'})`
          : `Partida encerrada: vitória das ${r.winner === 'w' ? 'Brancas' : 'Pretas'} (${r.reason || ''})`;
      } else if (st.state === 'mate') {
        banner.textContent = `Xeque-mate! Vitória das ${st.winner === 'w' ? 'Brancas' : 'Pretas'}`;
      } else if (st.state === 'stale') {
        banner.textContent = 'Empate por afogamento.';
      } else if (st.state === 'check') {
        banner.textContent = `Xeque! Vez das ${state.engine.turn === 'w' ? 'Brancas' : 'Pretas'}`;
      } else {
        banner.textContent = `Vez das ${state.engine.turn === 'w' ? 'Brancas' : 'Pretas'}`;
      }
    }

    updateClockUI();
    renderEvalBar();
    renderHistory();
  }

  // Relógio local (1 Hz)
  setInterval(() => {
    if (state.gameMode === 'online') { updateClockUI(); return; }
    if (!state.clockOn || !state.clockStarted || state.paused || state.flagWinner || state.gameMode === 'free') return;
    if (state.engine.status().state === 'mate') return;
    const t = state.engine.turn;
    state.clocks[t] = Math.max(0, state.clocks[t] - 0.25);
    if (state.clocks[t] <= 0) {
      state.flagWinner = t === 'w' ? 'b' : 'w';
      clearAITimer();
      audio.play('mate');
      renderAll();
    } else {
      updateClockUI();
    }
  }, 250);

  // ---------- Abas laterais ----------
  document.querySelectorAll('.side-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.side;
      document.querySelectorAll('.side-tab').forEach(b => {
        const active = b.dataset.side === target;
        b.classList.toggle('border-emerald-500', active);
        b.classList.toggle('text-emerald-600', active);
        b.classList.toggle('dark:text-emerald-400', active);
        b.classList.toggle('border-transparent', !active);
      });
      ['modes', 'openings', 'puzzles', 'history', 'config'].forEach(id => {
        document.getElementById('side-' + id)?.classList.toggle('hidden', id !== target);
      });
    });
  });

  // ---------- Modos de jogo ----------
  function setGameMode(mode) {
    clearAITimer();
    stopOpeningDemo();
    state.gameMode = mode;
    document.querySelectorAll('.gmode-btn').forEach(b => {
      const active = b.dataset.mode === mode;
      b.classList.toggle('bg-emerald-600', active);
      b.classList.toggle('text-white', active);
      b.classList.toggle('bg-slate-200', !active);
      b.classList.toggle('dark:bg-slate-800', !active);
    });
    ['hvh', 'hva', 'ava', 'free', 'online', 'tournament'].forEach(m => {
      document.getElementById('mp-' + m)?.classList.toggle('hidden', m !== mode);
    });
  }

  document.querySelectorAll('.gmode-btn').forEach(btn => {
    btn.addEventListener('click', () => setGameMode(btn.dataset.mode));
  });

  function startNewLocalGame(fen = START_FEN) {
    clearAITimer();
    stopOpeningDemo();
    state.engine = new ChessEngine(fen);
    state.viewPly = 0;
    state.selected = null;
    state.legalSel = [];
    state.lastMove = null;
    state.hintSq = null;
    state.online.result = null;
    resetClocks();
    renderAll();
  }

  document.getElementById('btn-new-hvh')?.addEventListener('click', () => {
    const use960 = document.getElementById('variant960')?.checked;
    startNewLocalGame(use960 ? random960() : START_FEN);
  });

  document.getElementById('btn-new-hva')?.addEventListener('click', () => {
    const human = getHumanColor();
    state.flipped = human === 'b';
    startNewLocalGame(START_FEN);
    scheduleAIMoveIfNeeded();
  });

  document.getElementById('btn-new-ava')?.addEventListener('click', () => {
    state.avaPaused = false;
    const pauseBtn = document.getElementById('btn-pause-ava');
    if (pauseBtn) pauseBtn.textContent = 'Pausar';
    startNewLocalGame(START_FEN);
    scheduleAIMoveIfNeeded();
  });

  document.getElementById('btn-pause-ava')?.addEventListener('click', (e) => {
    state.avaPaused = !state.avaPaused;
    e.currentTarget.textContent = state.avaPaused ? 'Retomar' : 'Pausar';
    if (!state.avaPaused) scheduleAIMoveIfNeeded();
    else clearAITimer();
  });

  // ---------- Bots & Elo ----------
  function syncBotPreview() {
    const p = BOT_PROFILES[state.botId] || BOT_PROFILES.custom;
    const customWrap = document.getElementById('custom-elo-wrap');
    if (customWrap) customWrap.classList.toggle('hidden', state.botId !== 'custom');
    const nameEl = document.getElementById('bot-preview-name');
    const tierEl = document.getElementById('bot-preview-tier');
    const quoteEl = document.getElementById('bot-preview-quote');
    const badgeEl = document.getElementById('custom-bot-badge');
    if (nameEl) nameEl.textContent = state.botId === 'custom' ? `IA Elo ${state.customElo}` : p.name;
    if (tierEl) tierEl.textContent = state.botId === 'custom' ? `Nível ${eloToLevel(state.customElo)}` : p.tier;
    if (quoteEl) quoteEl.textContent = p.quote;
    if (badgeEl) badgeEl.textContent = `Elo ${state.customElo}`;
  }

  document.querySelectorAll('.bot-card').forEach(card => {
    card.addEventListener('click', () => {
      state.botId = card.dataset.bot || 'lucas';
      document.querySelectorAll('.bot-card').forEach(c => {
        const active = c === card;
        c.classList.toggle('border-emerald-500', active);
        c.classList.toggle('bg-emerald-500/10', active);
        c.classList.toggle('border-transparent', !active);
      });
      syncBotPreview();
    });
  });

  document.getElementById('ai-elo-slider')?.addEventListener('input', (e) => {
    state.customElo = Number(e.target.value) || 1200;
    const disp = document.getElementById('ai-elo-display');
    if (disp) disp.textContent = `${state.customElo} • Nível ${eloToLevel(state.customElo)}`;
    syncBotPreview();
  });

  // ---------- Controle de tempo ----------
  const presetSel = document.getElementById('time-preset');
  const customBox = document.getElementById('custom-time');
  const timeDesc = document.getElementById('time-description');
  const timeEnabled = document.getElementById('time-enabled');

  function syncTimePreset() {
    const val = presetSel?.value || '300,0';
    if (customBox) customBox.hidden = val !== 'custom';
    let base = 300, inc = 0;
    if (val === 'custom') {
      const m = Math.max(0, Number(document.getElementById('custom-min')?.value || 5));
      const s = Math.max(0, Number(document.getElementById('custom-sec')?.value || 0));
      inc = Math.max(0, Number(document.getElementById('custom-inc')?.value || 0));
      base = m * 60 + s;
    } else {
      const [b, i] = val.split(',').map(Number);
      base = b || 300;
      inc = i || 0;
    }
    state.baseSeconds = base;
    state.incrementSeconds = inc;
    state.clocks = { w: base, b: base };
    if (timeDesc) timeDesc.textContent = `${Math.round(base / 60)} min por jogador, incremento de ${inc}s.`;
    updateClockUI();
  }

  presetSel?.addEventListener('change', syncTimePreset);
  ['custom-min', 'custom-sec', 'custom-inc'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', syncTimePreset);
  });
  timeEnabled?.addEventListener('change', () => {
    state.clockOn = Boolean(timeEnabled.checked);
    const hvhChk = document.getElementById('chk-clock-hvh');
    if (hvhChk) hvhChk.checked = state.clockOn;
  });
  document.getElementById('chk-clock-hvh')?.addEventListener('change', (e) => {
    state.clockOn = Boolean(e.target.checked);
    if (timeEnabled) timeEnabled.checked = state.clockOn;
  });
  document.getElementById('clock-pause')?.addEventListener('click', (e) => {
    state.paused = !state.paused;
    e.currentTarget.textContent = state.paused ? 'Retomar relógio' : 'Pausar relógio';
    if (!state.paused) scheduleAIMoveIfNeeded();
    else clearAITimer();
    updateClockUI();
  });

  // ---------- Modo Livre & FEN ----------
  document.querySelectorAll('.ft-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.freeTool = btn.dataset.tool || 'move';
      document.querySelectorAll('.ft-btn').forEach(b => {
        const active = b === btn;
        b.classList.toggle('bg-emerald-600', active);
        b.classList.toggle('text-white', active);
      });
    });
  });

  document.getElementById('btn-load-fen')?.addEventListener('click', () => {
    const fen = document.getElementById('input-fen')?.value?.trim();
    if (!fen) return;
    startNewLocalGame(fen);
    toast('FEN carregado.');
  });

  document.getElementById('btn-free-clear')?.addEventListener('click', () => {
    startNewLocalGame('8/8/8/8/8/8/8/8 w - - 0 1');
  });

  document.getElementById('btn-free-start')?.addEventListener('click', () => {
    startNewLocalGame(START_FEN);
  });

  // ---------- Online (Socket.IO autoritativo) ----------
  function setOnlineStatus(txt) {
    const el = document.getElementById('online-status');
    if (el) el.textContent = `Status: ${txt}`;
  }

  function ensureSocket() {
    if (state.online.socket) return state.online.socket;
    if (typeof window.io !== 'function') {
      toast('Socket.IO client não carregado.');
      return null;
    }
    const socket = window.io({ transports: ['websocket', 'polling'] });
    state.online.socket = socket;

    socket.on('connect', () => {
      state.online.connected = true;
      setOnlineStatus(state.online.roomCode ? `Conectado (${state.online.roomCode})` : 'Conectado');
    });
    socket.on('disconnect', () => {
      state.online.connected = false;
      setOnlineStatus('Desconectado');
    });
    socket.on('room_state', (payload) => {
      if (!payload) return;
      state.online.roomCode = payload.roomCode || state.online.roomCode;
      state.online.color = payload.yourColor || state.online.color;
      state.online.result = payload.result || null;
      state.online.lastServerClocks = payload.clocks || null;
      state.online.lastServerTime = payload.serverTime || (Date.now() / 1000);

      const prevHist = state.engine.history;
      state.engine = new ChessEngine(payload.fen || START_FEN);
      state.engine.history = (payload.history || []).map(h => ({ san: h.san, uci: h.uci, fen: payload.fen }));
      state.viewPly = state.engine.history.length;
      if (payload.lastMove && payload.lastMove.length >= 4) {
        const f = state.engine.algToRC(payload.lastMove.slice(0, 2));
        const t = state.engine.algToRC(payload.lastMove.slice(2, 4));
        state.lastMove = { from: f, to: t };
      }
      state.flipped = state.online.color === 'b';
      if (prevHist.length !== state.engine.history.length) audio.play('move');
      setOnlineStatus(`Sala ${state.online.roomCode} • Você: ${state.online.color === 'w' ? 'Brancas' : 'Pretas'}`);
      renderAll();
    });
    return socket;
  }

  document.getElementById('btn-create-room')?.addEventListener('click', () => {
    const sock = ensureSocket();
    if (!sock) return;
    const tc = state.clockOn ? { initial: state.baseSeconds, increment: state.incrementSeconds } : null;
    sock.emit('create_game', { name: 'Jogador 1', color: 'w', time_control: tc }, (res) => {
      if (!res || res.ok === false) { toast(res?.error || 'Erro ao criar sala.'); return; }
      state.online.roomCode = res.roomCode;
      state.online.token = res.token;
      state.online.color = res.color;
      const inp = document.getElementById('input-room');
      if (inp) inp.value = res.roomCode;
      setOnlineStatus(`Sala ${res.roomCode} criada`);
      toast(`Sala ${res.roomCode} criada.`);
    });
  });

  document.getElementById('btn-join-room')?.addEventListener('click', () => {
    const code = document.getElementById('input-room')?.value?.trim().toUpperCase();
    if (!code) { toast('Informe o código da sala.'); return; }
    const sock = ensureSocket();
    if (!sock) return;
    sock.emit('join_game', { room_code: code, name: 'Jogador 2', token: state.online.token || undefined }, (res) => {
      if (!res || res.ok === false) { toast(res?.error || 'Erro ao entrar na sala.'); return; }
      state.online.roomCode = res.roomCode;
      state.online.token = res.token;
      state.online.color = res.color;
      toast(`Conectado à sala ${res.roomCode}.`);
    });
  });

  document.getElementById('btn-copy-room')?.addEventListener('click', async () => {
    const code = state.online.roomCode || document.getElementById('input-room')?.value?.trim();
    if (!code) return;
    try { await navigator.clipboard?.writeText(code); toast('Código copiado.'); } catch {}
  });

  // ---------- Campeonato ----------
  document.getElementById('btn-gen-tourn')?.addEventListener('click', () => {
    const size = Number(document.getElementById('tourn-size')?.value || 4);
    const bracket = document.getElementById('tourn-bracket');
    if (!bracket) return;
    const players = Array.from({ length: size }, (_, i) => `Jogador ${i + 1}`);
    const matches = [];
    for (let i = 0; i < players.length; i += 2) {
      const winner = Math.random() < 0.5 ? players[i] : players[i + 1];
      matches.push(`<div class="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex justify-between"><span>${players[i]} vs ${players[i + 1]}</span><span class="text-emerald-500 font-bold">→ ${winner}</span></div>`);
    }
    bracket.innerHTML = matches.join('');
    toast(`Chaveamento de ${size} jogadores gerado.`);
  });

  // ---------- Aberturas ----------
  function renderOpeningsList() {
    const list = document.getElementById('opening-list');
    if (!list) return;
    const q = state.openingFilter.toLowerCase();
    const filtered = OPENINGS.map((o, idx) => ({ o, idx })).filter(({ o }) => !q || o.name.toLowerCase().includes(q) || o.eco.toLowerCase().includes(q));
    list.innerHTML = filtered.map(({ o, idx }) => {
      const active = idx === state.openingIdx;
      return `<button type="button" data-oidx="${idx}" class="w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex justify-between ${active ? 'bg-emerald-600 text-white font-bold' : 'bg-slate-100 dark:bg-slate-800'}"><span class="truncate">${o.name}</span><span class="font-mono ml-2">${o.eco}</span></button>`;
    }).join('');
    list.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      state.openingIdx = Number(b.dataset.oidx);
      syncOpeningDetail();
      renderOpeningsList();
    }));
  }

  function syncOpeningDetail() {
    const o = OPENINGS[state.openingIdx] || OPENINGS[0];
    const t = document.getElementById('op-title');
    const e = document.getElementById('op-eco');
    const s = document.getElementById('op-san');
    const d = document.getElementById('op-desc');
    if (t) t.textContent = o.name;
    if (e) e.textContent = o.eco;
    if (s) s.textContent = o.san;
    if (d) d.textContent = o.desc;
  }

  document.getElementById('opening-search')?.addEventListener('input', (e) => {
    state.openingFilter = e.target.value || '';
    renderOpeningsList();
  });
  document.getElementById('btn-op-prev')?.addEventListener('click', () => {
    state.openingIdx = (state.openingIdx - 1 + OPENINGS.length) % OPENINGS.length;
    syncOpeningDetail(); renderOpeningsList();
  });
  document.getElementById('btn-op-next')?.addEventListener('click', () => {
    state.openingIdx = (state.openingIdx + 1) % OPENINGS.length;
    syncOpeningDetail(); renderOpeningsList();
  });
  document.getElementById('btn-op-play')?.addEventListener('click', () => {
    stopOpeningDemo();
    const o = OPENINGS[state.openingIdx] || OPENINGS[0];
    startNewLocalGame(START_FEN);
    let step = 0;
    state.openingTimer = setInterval(() => {
      if (step >= o.uci.length) { stopOpeningDemo(); return; }
      const entry = state.engine.moveUci(o.uci[step++]);
      state.viewPly = state.engine.history.length;
      if (entry) { state.lastMove = entry.move; audio.play('move'); renderAll(entry.move); }
    }, 450);
  });
  document.getElementById('btn-op-playpos')?.addEventListener('click', () => {
    stopOpeningDemo();
    const o = OPENINGS[state.openingIdx] || OPENINGS[0];
    startNewLocalGame(START_FEN);
    for (const uci of o.uci) {
      const entry = state.engine.moveUci(uci);
      if (entry) state.lastMove = entry.move;
    }
    state.viewPly = state.engine.history.length;
    renderAll();
  });

  // ---------- Puzzles ----------
  function loadPuzzle() {
    const arr = PUZZLES[state.puzzleCat] || PUZZLES.m1;
    const puz = arr[state.puzzleIdx % arr.length];
    startNewLocalGame(puz.fen);
    const title = document.getElementById('puz-title');
    const turn = document.getElementById('puz-turn');
    const fb = document.getElementById('puz-feedback');
    if (title) title.textContent = puz.title;
    if (turn) turn.textContent = state.engine.turn === 'w' ? 'Brancas' : 'Pretas';
    if (fb) fb.textContent = `Encontre o lance para mate em ${puz.mate}!`;
  }

  document.querySelectorAll('.pcat-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.puzzleCat = btn.dataset.pcat || 'm1';
      state.puzzleIdx = 0;
      document.querySelectorAll('.pcat-btn').forEach(b => {
        const active = b === btn;
        b.classList.toggle('bg-emerald-600', active);
        b.classList.toggle('text-white', active);
      });
      loadPuzzle();
    });
  });
  document.getElementById('btn-puz-hint')?.addEventListener('click', () => {
    const move = bestAIMove(state.engine, 3, { timeBudgetMs: 400 });
    if (move) { state.hintSq = { from: move.from, to: move.to }; renderAll(); }
  });
  document.getElementById('btn-puz-sol')?.addEventListener('click', () => {
    const move = bestAIMove(state.engine, 4, { timeBudgetMs: 600 });
    if (move) { commitMove(move); }
  });
  document.getElementById('btn-puz-retry')?.addEventListener('click', loadPuzzle);
  document.getElementById('btn-puz-next')?.addEventListener('click', () => { state.puzzleIdx++; loadPuzzle(); });

  // ---------- Histórico & Navegação ----------
  const setViewPly = (ply) => {
    state.viewPly = Math.max(0, Math.min(state.engine.history.length, ply));
    state.selected = null; state.legalSel = [];
    renderAll();
  };
  document.getElementById('btn-nav-start')?.addEventListener('click', () => setViewPly(0));
  document.getElementById('btn-nav-prev')?.addEventListener('click', () => setViewPly(state.viewPly - 1));
  document.getElementById('btn-nav-next')?.addEventListener('click', () => setViewPly(state.viewPly + 1));
  document.getElementById('btn-nav-end')?.addEventListener('click', () => setViewPly(state.engine.history.length));
  document.getElementById('btn-copy-pgn')?.addEventListener('click', async () => {
    try { await navigator.clipboard?.writeText(buildPGN()); toast('PGN copiado.'); } catch {}
  });
  document.getElementById('save-pgn')?.addEventListener('click', () => {
    const blob = new Blob([buildPGN()], { type: 'application/x-chess-pgn;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'xadrez-vetorial-9.1.pgn';
    a.click();
    URL.revokeObjectURL(a.href);
  });

  // ---------- Controles de animação & cabeçalho ----------
  document.getElementById('select-speed')?.addEventListener('change', (e) => {
    state.animMs = Number(e.target.value) || 0;
  });
  document.getElementById('btn-toggle-arrows')?.addEventListener('click', (e) => {
    state.showArrows = !state.showArrows;
    e.currentTarget.textContent = `Setas: ${state.showArrows ? 'ON' : 'OFF'}`;
    renderAll();
  });
  document.getElementById('btn-toggle-fx')?.addEventListener('click', (e) => {
    state.showFx = !state.showFx;
    e.currentTarget.textContent = `Partículas: ${state.showFx ? 'ON' : 'OFF'}`;
  });
  document.getElementById('btn-replay-move')?.addEventListener('click', () => {
    if (state.lastMove) renderAll(state.lastMove);
  });
  document.getElementById('btn-demo-anim')?.addEventListener('click', () => {
    const sample = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'g8f6'];
    startNewLocalGame(START_FEN);
    let i = 0;
    stopOpeningDemo();
    state.openingTimer = setInterval(() => {
      if (i >= sample.length) { stopOpeningDemo(); return; }
      const entry = state.engine.moveUci(sample[i++]);
      state.viewPly = state.engine.history.length;
      if (entry) { state.lastMove = entry.move; audio.play('move'); renderAll(entry.move); }
    }, Math.max(220, state.animMs + 140));
  });
  document.getElementById('btn-flip')?.addEventListener('click', () => {
    state.flipped = !state.flipped;
    renderAll();
  });
  document.getElementById('btn-undo')?.addEventListener('click', () => {
    if (state.gameMode === 'online') { toast('Desfazer indisponível em sala online.'); return; }
    clearAITimer();
    if (!state.engine.undo()) return;
    if (state.gameMode === 'hva' && state.engine.turn !== getHumanColor() && state.engine.history.length) {
      state.engine.undo();
    }
    state.viewPly = state.engine.history.length;
    state.lastMove = state.engine.history.at(-1)?.move || null;
    state.flagWinner = null;
    renderAll();
  });
  document.getElementById('btn-sound-toggle')?.addEventListener('click', (e) => {
    const on = audio.toggle();
    e.currentTarget.textContent = on ? '🔊 Som: ON' : '🔇 Som: OFF';
  });
  document.getElementById('btn-theme-toggle')?.addEventListener('click', () => {
    document.documentElement.classList.toggle('dark');
  });
  document.getElementById('show-eval')?.addEventListener('change', renderEvalBar);

  // ---------- Estilos de peças & temas ----------
  document.querySelectorAll('.pstyle-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.pieceStyle = btn.dataset.pstyle || 'staunton';
      document.querySelectorAll('.pstyle-btn').forEach(b => {
        const active = b === btn;
        b.setAttribute('aria-pressed', String(active));
        b.classList.toggle('bg-emerald-600', active);
        b.classList.toggle('text-white', active);
      });
      renderAll();
    });
  });

  document.querySelectorAll('.btheme-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.boardTheme = btn.dataset.btheme || 'emerald';
      document.body.dataset.board = state.boardTheme;
      document.querySelectorAll('.btheme-btn').forEach(b => {
        const active = b === btn;
        b.classList.toggle('bg-emerald-600', active);
        b.classList.toggle('text-white', active);
      });
    });
  });

  document.getElementById('color-light')?.addEventListener('input', (e) => {
    document.documentElement.style.setProperty('--sq-light', e.target.value);
  });
  document.getElementById('color-dark')?.addEventListener('input', (e) => {
    document.documentElement.style.setProperty('--sq-dark', e.target.value);
  });

  renderOpeningsList();
  syncOpeningDetail();
  syncBotPreview();

  return {
    state,
    audio,
    renderAll,
    bestAIMove: (depth, opts) => bestAIMove(state.engine, depth, opts),
    evalCurrent: () => evalEng(state.engine),
    newGame960: () => startNewLocalGame(random960()),
    openings: OPENINGS,
    puzzles: PUZZLES,
    getPieceSVG,
    safeStorage,
    recordProfile8
  };
}
