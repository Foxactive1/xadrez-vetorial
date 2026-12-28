import { ChessEngine, START_FEN, evalEng, bestAIMove, OPENINGS, PUZZLES, random960, validateFen } from './chess-core.js';
import { createAudioSynth, getPieceSVG, createBoardRenderer } from './board-ui.js';
import { ACADEMY_LESSONS } from './academy.js';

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

// Rotulo da fase pelo numero de confrontos: 1=Final, 2=Semifinais, 4=Quartas, 8=Oitavas.
export function tournamentRoundLabel(matches) {
  const names = ['Final', 'Semifinais', 'Quartas de final', 'Oitavas de final', 'Primeira fase'];
  const idx = Math.round(Math.log2(Math.max(1, matches)));
  return names[Math.min(names.length - 1, idx)];
}

// SAN padrao (ingles) -> exibicao pt-BR. So para tela: o PGN exportado/copiado
// continua no SAN padrao (Qa8#), compativel com outros programas.
export function sanToPtBr(san) {
  const map = { K: 'R', Q: 'D', R: 'T', B: 'B', N: 'C' };
  return String(san || '')
    .replace(/(^|[\s.])([KQRBN])(?=[a-hx0-9])/g, (m, pre, piece) => pre + map[piece])
    .replace(/=([QRBN])/g, (m, piece) => '=' + map[piece]);
}

// Pilha de snapshots do relogio (um por lance, estado ANTES do lance),
// para o Desfazer restaurar os tempos em vez de manter o tempo ja gasto.
export function pushClockSnapshot(stack, clocks, started) {
  stack.push({ clocks: { w: clocks.w, b: clocks.b }, started: Boolean(started) });
  return stack;
}
export function popClockSnapshot(stack) {
  return stack.pop() || null;
}

// Academia: quantos lances o Desfazer volta. O aluno joga de brancas;
// desfazer so a resposta das pretas deixaria a vez com as pretas e a
// seta apontando lance que o aluno nao pode jogar. Entao: resposta
// pendente (vez das pretas) volta 1; par completo volta 2 (pretas+brancas).
export function academyUndoCount(ply, turn) {
  if (!ply || ply <= 0) return 0;
  return turn === 'b' ? 1 : Math.min(2, ply);
}

// Mantem o progresso da aula sincronizado com o motor apos desfazer.
export function applyAcademyUndo(academy, undone) {
  if (undone > 0) {
    academy.ply = Math.max(0, academy.ply - undone);
    academy.done = false;
  }
  return academy;
}

// Abas de estudo/navegacao: o relogio da partida pausa enquanto o
// jogador esta nelas e retoma ao voltar para Modos/Historico.
export const STUDY_TABS = ['openings', 'puzzles', 'config', 'academy'];
export function clockPausedForStudy(tab) {
  return STUDY_TABS.includes(tab);
}

// O relogio local so anda em partida de verdade: nunca em puzzle,
// aula da Academia ou aba de estudo (antes corria e dava para perder
// por tempo explorando o app).
export function shouldTickClock(s) {
  return Boolean(
    s.clockOn && s.clockStarted && !s.paused && !s.clockAutoPaused &&
    !s.flagWinner && s.gameMode !== 'free' &&
    !s.puzzleActive && !s.academyActive
  );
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
    clockHistory: [],
    flagWinner: null,
    paused: false,
    clockAutoPaused: false,
    activeSideTab: 'modes',
    savedGame: null,
    savedFromTab: null,
    openingPly: 0,
    openingStudy: false,
    firstMoveHintDismissed: safeStorage.read('xv-first-move-hint-dismissed', false),
    avaPaused: false,
    recorded: false,
    pendingPromo: null,
    premove: null,
    premoveSel: null,
    suppressClickUntil: 0,
    puzzle: { active: false, side: 'w', mateIn: 1, movesLeft: 1, solved: false },
    academy: { active: false, index: 0, ply: 0, done: false, replyTimer: null },
    tournament: { rounds: [], round: 0 },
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
      drawOffer: null,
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
    state.clockHistory = [];
    state.flagWinner = null;
    state.paused = false;
    state.recorded = false;
    updateClockUI();
  }

  function recordClockSnapshot() {
    pushClockSnapshot(state.clockHistory, state.clocks, state.clockStarted);
  }

  function restoreClockSnapshot() {
    const snap = popClockSnapshot(state.clockHistory);
    if (!snap) return;
    state.clocks = { ...snap.clocks };
    state.clockStarted = snap.started;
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
      topEl.classList.toggle('clock-active', !state.paused && !state.clockAutoPaused && !state.puzzle.active && !state.academy.active && state.engine.turn === topColor && !state.flagWinner);
      topEl.classList.toggle('clock-low', val <= 20);
    }
    if (botEl) {
      const val = botColor === 'w' ? wClock : bClock;
      botEl.textContent = fmtClock(val);
      botEl.classList.toggle('clock-active', !state.paused && !state.clockAutoPaused && !state.puzzle.active && !state.academy.active && state.engine.turn === botColor && !state.flagWinner);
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
      const wSan = sanToPtBr(hist[i]?.san || '');
      const bSan = sanToPtBr(hist[i + 1]?.san || '');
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
    const st = state.engine.status();
    const result = state.flagWinner ? (state.flagWinner === 'w' ? '1-0' : '0-1')
      : st.state === 'mate' ? (st.winner === 'w' ? '1-0' : '0-1')
      : ['stale', 'draw'].includes(st.state) ? '1/2-1/2' : '*';
    const setup = state.engine.snapshots[0] !== START_FEN ? `\n[SetUp "1"]\n[FEN "${state.engine.snapshots[0]}"]` : '';
    return `[Event "Xadrez Vetorial 9.6"]\n[Result "${result}"]${setup}\n\n${lines.join(' ')} ${result}`.trim();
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

    if (state.academy.active) {
      const lesson = ACADEMY_LESSONS[state.academy.index];
      const expected = lesson?.moves[state.academy.ply];
      const actual = state.engine.moveToUci(cand);
      if (state.academy.done || !expected || expected.color !== 'w' || expected.uci !== actual) {
        toast('Siga a seta verde para encontrar o lance desta etapa.');
        state.selected = null; state.legalSel = []; renderAll(); return;
      }
    }

    const prevTurn = state.engine.turn;
    recordClockSnapshot();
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
    if (state.academy.active) {
      state.academy.ply++;
      const next = ACADEMY_LESSONS[state.academy.index]?.moves[state.academy.ply];
      const feedback = document.getElementById('academy-feedback');
      if (next?.color === 'b') {
        if (feedback) feedback.textContent = 'Boa! Agora observe a resposta das pretas…';
        clearTimeout(state.academy.replyTimer);
        state.academy.replyTimer = setTimeout(() => {
          const reply = ACADEMY_LESSONS[state.academy.index]?.moves[state.academy.ply];
          if (reply?.color === 'b') recordClockSnapshot();
          const entry = reply?.color === 'b' ? state.engine.moveUci(reply.uci) : null;
          if (!entry) {
            if (feedback) feedback.textContent = 'A sequência desta aula precisa ser revisada. Reinicie ou escolha outra aula.';
            state.academy.done = true; renderAll(); return;
          }
          state.academy.ply++;
          state.lastMove = entry.move; state.viewPly = state.engine.history.length;
          const upcoming = ACADEMY_LESSONS[state.academy.index]?.moves[state.academy.ply];
          if (!upcoming) finishAcademyLesson();
          else if (feedback) feedback.textContent = upcoming.explanation || 'Sua vez: siga a seta verde.';
          renderAll(entry.move);
        }, 420);
      } else if (!next) {
        finishAcademyLesson();
      } else if (feedback) {
        feedback.textContent = next.explanation || 'Continue seguindo a seta verde.';
      }
      return;
    }
    if (state.puzzle.active && prevTurn === state.puzzle.side) { afterPuzzleMove(); return; }
    scheduleAIMoveIfNeeded();
    tryPremove();
  }

  function finishAcademyLesson() {
    state.academy.done = true;
    const done = safeStorage.read('xv-academy-completed-v1', []);
    if (!done.includes(state.academy.index)) {
      done.push(state.academy.index);
      safeStorage.write('xv-academy-completed-v1', done);
    }
    const feedback = document.getElementById('academy-feedback');
    if (feedback) feedback.textContent = 'Aula concluída! Você pode revisar os lances ou escolher a próxima aula.';
    const progress = document.getElementById('academy-progress');
    if (progress) progress.textContent = `${done.length} de ${ACADEMY_LESSONS.length} aulas concluídas`;
    renderAll();
  }

  function undoAcademyMove() {
    // Cancela a resposta pendente das pretas: sem isso o timer jogaria
    // na posicao ja desfeita, na vez errada.
    clearTimeout(state.academy.replyTimer);
    state.academy.replyTimer = null;
    const count = academyUndoCount(state.academy.ply, state.engine.turn);
    let undone = 0;
    while (undone < count && state.engine.undo()) {
      restoreClockSnapshot();
      undone++;
    }
    if (!undone) return;
    applyAcademyUndo(state.academy, undone);
    state.viewPly = state.engine.history.length;
    state.lastMove = state.engine.history.at(-1)?.move || null;
    state.selected = null;
    state.legalSel = [];
    state.flagWinner = null;
    const feedback = document.getElementById('academy-feedback');
    const expected = ACADEMY_LESSONS[state.academy.index]?.moves[state.academy.ply];
    if (feedback) feedback.textContent = expected?.explanation || 'Sua vez: siga a seta verde.';
    renderAll();
  }

  function renderAcademyList() {
    const list = document.getElementById('academy-list');
    if (!list) return;
    const done = safeStorage.read('xv-academy-completed-v1', []);
    list.innerHTML = ACADEMY_LESSONS.map((lesson, index) => {
      const active = index === state.academy.index;
      const checked = done.includes(index);
      return `<button type="button" data-academy-index="${index}" class="w-full text-left p-2.5 rounded-xl border text-xs ${active ? 'border-emerald-500 bg-emerald-500/10' : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'}"><span class="font-bold">${checked ? '✓ ' : ''}${index + 1}. ${lesson.title}</span><span class="block opacity-70 mt-1">${lesson.topic} · ${lesson.moves.length} lances</span></button>`;
    }).join('');
    list.querySelectorAll('[data-academy-index]').forEach(button => button.addEventListener('click', () => startAcademyLesson(Number(button.dataset.academyIndex))));
    const progress = document.getElementById('academy-progress');
    if (progress) progress.textContent = `${done.length} de ${ACADEMY_LESSONS.length} aulas concluídas`;
  }

  function startAcademyLesson(index = state.academy.index) {
    const lesson = ACADEMY_LESSONS[index];
    if (!lesson) return;
    clearAITimer(); stopOpeningDemo();
    clearTimeout(state.academy.replyTimer);
    state.gameMode = 'hvh';
    state.flipped = false;
    state.academy = { active: true, index, ply: 0, done: false, replyTimer: null };
    startNewLocalGame(lesson.fen);
    state.academy.active = true;
    state.academy.index = index;
    state.academy.ply = 0;
    state.academy.done = false;
    const title = document.getElementById('academy-title');
    const feedback = document.getElementById('academy-feedback');
    if (title) title.textContent = lesson.title;
    if (feedback) feedback.textContent = lesson.intro;
    document.querySelectorAll('.side-tab').forEach(button => {
      const active = button.dataset.side === 'academy';
      button.classList.toggle('border-emerald-500', active);
      button.classList.toggle('text-emerald-600', active);
      button.classList.toggle('dark:text-emerald-400', active);
      button.classList.toggle('border-transparent', !active);
    });
    ['modes','openings','puzzles','history','config','academy'].forEach(id => document.getElementById('side-' + id)?.classList.toggle('hidden', id !== 'academy'));
    renderAcademyList();
    renderAll();
  }

  document.getElementById('academy-start')?.addEventListener('click', () => startAcademyLesson(state.academy.index));
  document.getElementById('academy-next')?.addEventListener('click', () => startAcademyLesson((state.academy.index + 1) % ACADEMY_LESSONS.length));

  function afterPuzzleMove() {
    const fb = document.getElementById('puz-feedback');
    const st = state.engine.status();
    if (st.state === 'mate') {
      state.puzzle.solved = true;
      if (fb) fb.textContent = '✅ Xeque-mate! Puzzle resolvido.';
      audio.play('mate');
      return;
    }
    state.puzzle.movesLeft -= 1;
    if (state.puzzle.movesLeft <= 0) {
      if (fb) fb.textContent = '❌ Não foi mate no prazo. Reinicie e tente outra linha.';
      return;
    }
    if (fb) fb.textContent = 'Bom lance! O adversário responde…';
    state.aiBusy = true;
    state.aiTimer = setTimeout(() => {
      const sol = state.puzzle.solution || [];
      const played = state.engine.history.map(h => state.engine.moveToUci(h.move));
      const onLine = played.every((u, i) => sol[i] === u);
      const replyUci = onLine ? sol[played.length] : null;
      const reply = replyUci
        ? state.engine.legalMoves().find(m => state.engine.moveToUci(m) === replyUci)
        : bestAIMove(state.engine, 4, { timeBudgetMs: 600 });
      state.aiBusy = false;
      if (reply) {
        recordClockSnapshot();
        state.engine.move(reply);
        state.viewPly = state.engine.history.length;
        state.lastMove = reply;
        audio.play(reply.cap ? 'capture' : 'move');
        renderAll(reply);
      }
      const st2 = state.engine.status();
      if (fb && !state.puzzle.solved) fb.textContent = st2.state === 'mate'
        ? '❌ Você levou mate. Reinicie o puzzle.'
        : `Sua vez: mate em ${state.puzzle.movesLeft}.`;
    }, 450);
  }

  function tryPremove() {
    if (!state.premove) return;
    const isMyTurn = state.gameMode === 'online'
      ? state.online.color === state.engine.turn
      : state.gameMode === 'hva' && state.engine.turn === getHumanColor();
    if (!isMyTurn || state.aiBusy) return;
    const { from, to } = state.premove;
    state.premove = null;
    const cand = state.engine.legalMoves().find(m =>
      m.from.r === from.r && m.from.c === from.c &&
      ((m.to.r === to.r && m.to.c === to.c) || (m.castle && m.rookFile === to.c && m.to.r === to.r)) &&
      (!m.promo || m.promo === 'Q'));
    if (cand) { toast('Pré-lance executado.'); commitMove(cand); }
    else toast('Pré-lance não era mais legal e foi descartado.');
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
    if (Date.now() < state.suppressClickUntil) return;
    if (state.gameMode === 'free') {
      const tool = state.freeTool;
      if (tool === 'erase') {
        state.engine.board[r][c] = null;
        state.engine.snapshots = [state.engine.toFen()];
        state.engine.history = []; state.clockHistory = [];
        state.viewPly = 0;
        renderAll();
        return;
      }
      if (tool === 'move') {
        const piece = state.engine.board[r][c];
        if (state.selected && (state.selected.r !== r || state.selected.c !== c)) {
          state.engine.board[r][c] = state.engine.board[state.selected.r][state.selected.c];
          state.engine.board[state.selected.r][state.selected.c] = null;
          state.selected = null; state.legalSel = [];
          state.engine.snapshots = [state.engine.toFen()];
          state.engine.history = []; state.clockHistory = [];
          state.viewPly = 0;
          renderAll();
          return;
        }
        state.selected = piece ? { r, c } : null;
        state.legalSel = [];
        renderAll();
        return;
      }
      if (tool !== 'move') {
        state.engine.board[r][c] = tool;
        state.engine.snapshots = [state.engine.toFen()];
        state.engine.history = []; state.clockHistory = [];
        state.viewPly = 0;
        renderAll();
        return;
      }
    }

    if (state.viewPly !== state.engine.history.length || state.paused || state.gameMode === 'ava') return;
    if (state.flagWinner || state.engine.status().state === 'mate') return;
    if (state.puzzle.active && !state.puzzle.solved && state.engine.turn !== state.puzzle.side) return;

    const myColor = state.gameMode === 'online' ? state.online.color
      : state.gameMode === 'hva' ? getHumanColor() : null;
    if (myColor && state.engine.turn !== myColor) {
      const piece = state.engine.board[r][c];
      if (state.premoveSel && (state.premoveSel.r !== r || state.premoveSel.c !== c)) {
        state.premove = { from: state.premoveSel, to: { r, c } };
        state.premoveSel = null;
        toast('Pré-lance preparado. Clique em "Cancelar pré-lance" para desfazer.');
      } else if (piece && piece[0] === myColor) {
        state.premoveSel = { r, c };
        toast('Pré-lance: agora toque na casa de destino.');
      } else {
        state.premoveSel = null;
      }
      return;
    }
    if (state.aiBusy) return;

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

    const academyStep = state.academy.active && !state.academy.done && state.engine.turn === 'w'
      ? ACADEMY_LESSONS[state.academy.index]?.moves[state.academy.ply] : null;
    if (academyStep?.color === 'w') {
      const move = state.engine.legalMoves().find(m => state.engine.moveToUci(m) === academyStep.uci);
      if (move) renderer.renderArrow(move.from, move.to, state.flipped, true, '#22c55e');
      else arrowLayer.innerHTML = '';
    } else if (state.hintSq) renderer.renderArrow(state.hintSq.from, state.hintSq.to, state.flipped, state.showArrows, 'rgba(16,185,129,0.85)');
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
      } else if (st.state === 'draw') {
        const reasons = { 'insufficient-material': 'material insuficiente', '50-move': 'regra dos 50 lances', 'threefold-repetition': 'tripla repetição' };
        banner.textContent = `Empate (${reasons[st.reason] || st.reason || 'acordo'}).`;
      } else if (st.state === 'check') {
        banner.textContent = `Xeque! Vez das ${state.engine.turn === 'w' ? 'Brancas' : 'Pretas'}`;
      } else {
        banner.textContent = `Vez das ${state.engine.turn === 'w' ? 'Brancas' : 'Pretas'}`;
      }
    }

    const firstMoveHint = document.getElementById('first-move-hint');
    if (firstMoveHint) {
      firstMoveHint.hidden = state.firstMoveHintDismissed || state.engine.history.length > 0 || state.puzzle.active || state.academy.active;
    }
    updateClockUI();
    renderEvalBar();
    renderHistory();
  }

  // Relógio local (1 Hz)
  setInterval(() => {
    if (state.gameMode === 'online') { updateClockUI(); return; }
    if (!shouldTickClock({ ...state, puzzleActive: state.puzzle.active, academyActive: state.academy.active })) return;
    if (state.engine.status().state === 'mate') return;
    const t = state.engine.turn;
    state.clocks[t] = Math.max(0, state.clocks[t] - 0.25);
    if (state.clocks[t] <= 0) {
      const opp = t === 'w' ? 'b' : 'w';
      const probe = state.engine.clone();
      probe.board = probe.board.map(row => row.map(p => (p && p[0] === t ? null : p)));
      state.flagWinner = probe.insufficientMaterial() ? null : opp;
      if (!state.flagWinner) { state.paused = true; toast('Tempo esgotado, mas o adversário não tem material para mate: empate.'); }
      clearAITimer();
      audio.play('mate');
      renderAll();
    } else {
      updateClockUI();
    }
  }, 250);

  // ---------- Estudo (Puzzles/Aberturas) sem perder a partida ----------
  // Entrar num puzzle ou navegar os lances de uma abertura troca o
  // tabuleiro; a partida local em curso fica guardada e volta ao sair
  // da aba. Aula da Academia e sala online nao sao interrompidas.
  function studyBlockReason() {
    if (state.academy.active) return 'Aula da Academia em andamento: termine ou reinicie a aula antes de estudar puzzles/aberturas.';
    if (state.gameMode === 'online' && state.online.connected) return 'Sala online em andamento: termine ou saia da sala antes de estudar puzzles/aberturas.';
    return null;
  }

  function saveGameForStudy(fromTab) {
    if (state.savedGame && state.savedFromTab === fromTab) return true;
    if (studyBlockReason()) return false;
    state.savedGame = {
      engine: state.engine,
      gameMode: state.gameMode,
      flipped: state.flipped,
      viewPly: state.viewPly,
      lastMove: state.lastMove,
      hintSq: state.hintSq,
      clocks: { ...state.clocks },
      clockStarted: state.clockStarted,
      clockHistory: [...state.clockHistory],
      baseSeconds: state.baseSeconds,
      incrementSeconds: state.incrementSeconds,
      flagWinner: state.flagWinner,
      paused: state.paused,
      recorded: state.recorded
    };
    state.savedFromTab = fromTab;
    return true;
  }

  function restoreSavedGame() {
    const saved = state.savedGame;
    if (!saved) return false;
    state.savedGame = null;
    state.savedFromTab = null;
    state.openingStudy = false;
    state.puzzle.active = false;
    state.puzzle.solved = false;
    state.engine = saved.engine;
    state.flipped = saved.flipped;
    state.viewPly = saved.viewPly;
    state.lastMove = saved.lastMove;
    state.hintSq = saved.hintSq;
    state.selected = null;
    state.legalSel = [];
    state.premove = null;
    state.premoveSel = null;
    state.clocks = { ...saved.clocks };
    state.clockStarted = saved.clockStarted;
    state.clockHistory = [...saved.clockHistory];
    state.baseSeconds = saved.baseSeconds;
    state.incrementSeconds = saved.incrementSeconds;
    state.flagWinner = saved.flagWinner;
    state.paused = saved.paused;
    state.recorded = saved.recorded;
    setGameMode(saved.gameMode);
    renderAll();
    scheduleAIMoveIfNeeded();
    return true;
  }

  // ---------- Abas laterais ----------
  document.querySelectorAll('.side-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.side;
      const previous = state.activeSideTab;
      document.querySelectorAll('.side-tab').forEach(b => {
        const active = b.dataset.side === target;
        b.classList.toggle('border-emerald-500', active);
        b.classList.toggle('text-emerald-600', active);
        b.classList.toggle('dark:text-emerald-400', active);
        b.classList.toggle('border-transparent', !active);
      });
      ['modes', 'openings', 'puzzles', 'history', 'config', 'academy'].forEach(id => {
        document.getElementById('side-' + id)?.classList.toggle('hidden', id !== target);
      });
      state.activeSideTab = target;
      // Relogio pausa nas abas de estudo e retoma ao voltar ao jogo.
      state.clockAutoPaused = clockPausedForStudy(target);
      if (previous === 'puzzles' && target !== 'puzzles') {
        // Sair dos puzzles devolve a partida guardada (se houver).
        if (!restoreSavedGame()) { state.puzzle.active = false; renderAll(); }
      } else if (previous === 'openings' && target !== 'openings' && state.savedFromTab === 'openings') {
        restoreSavedGame();
      }
      if (target === 'puzzles' && previous !== 'puzzles' && !state.puzzle.active) {
        // Abrir a aba Puzzles carrega a posicao do puzzle no tabuleiro
        // (antes so trocava o painel e a partida seguia na tela).
        const blocked = studyBlockReason();
        if (blocked) toast(blocked);
        else if (saveGameForStudy('puzzles')) loadPuzzle();
      }
      updateClockUI();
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

  function startNewLocalGame(fen = START_FEN, keepSavedGame = false) {
    if (state.academy.active) { clearTimeout(state.academy.replyTimer); state.academy.active = false; }
    clearAITimer();
    stopOpeningDemo();
    if (!keepSavedGame) { state.savedGame = null; state.savedFromTab = null; state.openingStudy = false; }
    state.engine = new ChessEngine(fen);
    state.viewPly = 0;
    state.selected = null;
    state.legalSel = [];
    state.lastMove = null;
    state.hintSq = null;
    state.online.result = null;
    state.premove = null;
    state.premoveSel = null;
    state.puzzle.active = false;
    state.puzzle.solved = false;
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
    const avatarEl = document.getElementById('bot-preview-avatar');
    const cardAvatar = document.querySelector(`.bot-card[data-bot="${state.botId}"] svg`);
    if (avatarEl && cardAvatar) avatarEl.innerHTML = cardAvatar.outerHTML;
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
      const prof = BOT_PROFILES[state.botId];
      const lvl = document.getElementById('ai-level');
      const sty = document.getElementById('ai-style');
      if (lvl && state.botId !== 'custom') lvl.value = String(prof.level);
      if (sty) sty.value = prof.style;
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
    state.clockHistory = [];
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
    if (!fen) { toast('Cole um FEN primeiro.'); return; }
    const check = validateFen(fen);
    if (!check.ok) { toast(check.error); return; }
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
      if (state.online.roomCode && state.online.token) {
        socket.emit('join_game', { room_code: state.online.roomCode, token: state.online.token }, (res) => {
          if (res && res.ok === false) toast(res.error || 'Não foi possível reconectar à sala.');
        });
      }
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
      state.online.drawOffer = payload.drawOffer || null;
      state.online.lastServerClocks = payload.clocks || null;
      state.online.lastServerTime = payload.serverTime || (Date.now() / 1000);

      const prevHist = state.engine.history;
      state.engine = new ChessEngine(payload.fen || START_FEN);
      state.engine.history = (payload.history || []).map(h => ({ san: h.san, uci: h.uci, fen: h.fen || payload.fen, prevFen: h.prevFen }));
      state.engine.snapshots = [payload.initialFen || START_FEN,
        ...state.engine.history.map(h => h.fen || payload.fen)];
      state.viewPly = state.engine.history.length;
      if (payload.lastMove && payload.lastMove.length >= 4) {
        const f = state.engine.algToRC(payload.lastMove.slice(0, 2));
        const t = state.engine.algToRC(payload.lastMove.slice(2, 4));
        state.lastMove = { from: f, to: t };
      }
      state.flipped = state.online.color === 'b';
      if (prevHist.length !== state.engine.history.length) audio.play('move');
      setOnlineStatus(`Sala ${state.online.roomCode} • Você: ${state.online.color === 'w' ? 'Brancas' : 'Pretas'}`);
      syncOnlineButtons();
      renderAll();
      tryPremove();
    });
    return socket;
  }

  function persistOnlineSession() {
    try {
      sessionStorage.setItem('xv-online', JSON.stringify({
        roomCode: state.online.roomCode, token: state.online.token, color: state.online.color
      }));
    } catch {}
  }

  function syncOnlineButtons() {
    const o = state.online;
    const incomingDraw = o.drawOffer && o.color && o.drawOffer !== o.color && !o.result;
    const show = (id, visible) => document.getElementById(id)?.classList.toggle('hidden', !visible);
    show('btn-online-accept-draw', Boolean(incomingDraw));
    show('btn-online-decline-draw', Boolean(incomingDraw));
    show('btn-online-rematch', Boolean(o.result));
    show('btn-online-resign', !o.result);
    show('btn-online-draw', !o.result && !incomingDraw);
    const drawStatus = document.getElementById('online-draw-status');
    if (drawStatus) {
      drawStatus.textContent = incomingDraw ? 'O adversário ofereceu empate.'
        : o.drawOffer && o.drawOffer === o.color ? 'Oferta de empate enviada; aguardando resposta.'
        : o.result ? 'Partida encerrada. Revanche troca as cores se os dois aceitarem.' : '';
    }
  }

  function onlineEmit(event) {
    const o = state.online;
    if (!o.socket || !o.roomCode) { toast('Conecte-se a uma sala online primeiro.'); return; }
    o.socket.emit(event, { room_code: o.roomCode }, (res) => {
      if (res && res.ok === false) toast(res.error || 'Ação rejeitada pelo servidor.');
      else if (event === 'request_rematch' && res?.waiting) toast('Revanche pedida; aguardando o adversário aceitar.');
    });
  }

  document.getElementById('btn-online-resign')?.addEventListener('click', () => onlineEmit('resign'));
  document.getElementById('btn-online-draw')?.addEventListener('click', () => onlineEmit('offer_draw'));
  document.getElementById('btn-online-accept-draw')?.addEventListener('click', () => onlineEmit('accept_draw'));
  document.getElementById('btn-online-decline-draw')?.addEventListener('click', () => onlineEmit('decline_draw'));
  document.getElementById('btn-online-rematch')?.addEventListener('click', () => onlineEmit('request_rematch'));
  document.getElementById('btn-online-leave')?.addEventListener('click', () => {
    onlineEmit('leave_game');
    state.online.roomCode = '';
    state.online.token = '';
    state.online.color = null;
    state.online.result = null;
    state.online.drawOffer = null;
    try { sessionStorage.removeItem('xv-online'); } catch {}
    const inp = document.getElementById('input-room');
    if (inp) inp.value = '';
    setOnlineStatus('Desconectado');
    syncOnlineButtons();
  });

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
      persistOnlineSession();
      setOnlineStatus(`Sala ${res.roomCode} criada`);
      toast(`Sala ${res.roomCode} criada.`);
    });
  });

  document.getElementById('btn-join-room')?.addEventListener('click', () => {
    const code = document.getElementById('input-room')?.value?.trim().toUpperCase();
    if (!code) { toast('Informe o código da sala.'); return; }
    const sock = ensureSocket();
    if (!sock) return;
    const sameRoom = state.online.roomCode === code;
    sock.emit('join_game', { room_code: code, name: 'Jogador 2', token: sameRoom ? (state.online.token || undefined) : undefined }, (res) => {
      if (!res || res.ok === false) { toast(res?.error || 'Erro ao entrar na sala.'); return; }
      state.online.roomCode = res.roomCode;
      state.online.token = res.token;
      state.online.color = res.color;
      persistOnlineSession();
      toast(`Conectado à sala ${res.roomCode}.`);
    });
  });

  document.getElementById('btn-copy-room')?.addEventListener('click', async () => {
    const code = state.online.roomCode || document.getElementById('input-room')?.value?.trim();
    if (!code) return;
    try { await navigator.clipboard?.writeText(code); toast('Código copiado.'); } catch {}
  });

  // ---------- Campeonato ----------
  function renderTournament() {
    const bracket = document.getElementById('tourn-bracket');
    if (!bracket) return;
    const t = state.tournament;
    if (!t.rounds.length) { bracket.innerHTML = ''; return; }
    bracket.innerHTML = t.rounds.map((matches, ri) => {
      const label = tournamentRoundLabel(matches.length);
      const rows = matches.map((m, mi) => {
        const btn = (name) => name
          ? `<button type="button" data-tround="${ri}" data-tmatch="${mi}" data-twinner="${name}" class="px-2 py-1 rounded-lg ${m.winner === name ? 'bg-emerald-600 text-white font-bold' : 'bg-slate-200 dark:bg-slate-800'}">${name}</button>`
          : '<span class="px-2 py-1 opacity-50">a definir</span>';
        return `<div class="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">${btn(m.a)}<span class="opacity-60">vs</span>${btn(m.b)}</div>`;
      }).join('');
      return `<div class="space-y-1.5"><p class="font-bold">${label}</p>${rows}</div>`;
    }).join('') + (t.champion ? `<p class="p-2 rounded-lg bg-emerald-600 text-white font-bold text-center">🏆 Campeão: ${t.champion}</p>` : '<p class="opacity-70">Clique no vencedor de cada confronto para avançar.</p>');
    bracket.querySelectorAll('button[data-twinner]').forEach(b => b.addEventListener('click', () => {
      const ri = Number(b.dataset.tround), mi = Number(b.dataset.tmatch);
      const match = t.rounds[ri][mi];
      if (!match.a || !match.b) return;
      match.winner = b.dataset.twinner;
      if (ri === t.rounds.length - 1) { t.champion = match.winner; }
      else {
        const next = t.rounds[ri + 1][Math.floor(mi / 2)];
        if (mi % 2 === 0) next.a = match.winner; else next.b = match.winner;
        next.winner = null;
        t.champion = null;
      }
      renderTournament();
    }));
  }

  document.getElementById('btn-gen-tourn')?.addEventListener('click', () => {
    const size = Number(document.getElementById('tourn-size')?.value || 4);
    const players = Array.from({ length: size }, (_, i) => `Jogador ${i + 1}`);
    const rounds = [];
    let count = size / 2;
    while (count >= 1) {
      rounds.push(Array.from({ length: count }, () => ({ a: null, b: null, winner: null })));
      count = Math.floor(count / 2);
    }
    rounds[0].forEach((m, i) => { m.a = players[i * 2]; m.b = players[i * 2 + 1]; });
    state.tournament = { rounds, round: 0, champion: null };
    renderTournament();
    toast(`Chaveamento de ${size} jogadores gerado. Clique nos vencedores.`);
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
      state.openingPly = 0;
      syncOpeningDetail();
      renderOpeningsList();
      // Se ja estava estudando no tabuleiro, volta a posicao inicial
      // da abertura recem-selecionada para navegar os lances dela.
      if (state.openingStudy) loadOpeningPosition(0);
    }));
  }

  function syncOpeningDetail() {
    const o = OPENINGS[state.openingIdx] || OPENINGS[0];
    const t = document.getElementById('op-title');
    const e = document.getElementById('op-eco');
    const s = document.getElementById('op-san');
    const d = document.getElementById('op-desc');
    const ply = document.getElementById('op-ply');
    if (t) t.textContent = o.name;
    if (e) e.textContent = o.eco;
    if (s) s.textContent = sanToPtBr(o.san);
    if (d) d.textContent = o.desc;
    if (ply) ply.textContent = `Lance ${state.openingPly} de ${o.uci.length} — use Anterior/Próximo para navegar a linha no tabuleiro.`;
  }

  // Monta a posicao da abertura selecionada apos `ply` lances.
  function loadOpeningPosition(ply) {
    const o = OPENINGS[state.openingIdx] || OPENINGS[0];
    state.openingPly = Math.max(0, Math.min(o.uci.length, ply));
    stopOpeningDemo();
    setGameMode('hvh');
    startNewLocalGame(START_FEN, true);
    state.openingStudy = true;
    for (const uci of o.uci.slice(0, state.openingPly)) {
      recordClockSnapshot(); const entry = state.engine.moveUci(uci);
      if (entry) state.lastMove = entry.move;
    }
    state.viewPly = state.engine.history.length;
    syncOpeningDetail();
    renderAll(state.lastMove);
  }

  // Anterior/Proximo navegam os LANCES da abertura selecionada
  // (antes trocavam para outra abertura da lista, confundindo o estudo).
  function stepOpening(delta) {
    const blocked = studyBlockReason();
    if (blocked) { toast(blocked); return; }
    const o = OPENINGS[state.openingIdx] || OPENINGS[0];
    const next = state.openingPly + delta;
    if (next < 0) { toast('Você já está no início da linha.'); return; }
    if (next > o.uci.length) { toast('Fim da linha desta abertura.'); return; }
    if (!state.openingStudy && !saveGameForStudy('openings')) return;
    loadOpeningPosition(next);
  }

  document.getElementById('opening-search')?.addEventListener('input', (e) => {
    state.openingFilter = e.target.value || '';
    renderOpeningsList();
  });
  document.getElementById('btn-op-prev')?.addEventListener('click', () => stepOpening(-1));
  document.getElementById('btn-op-next')?.addEventListener('click', () => stepOpening(1));
  document.getElementById('btn-op-play')?.addEventListener('click', () => {
    const blocked = studyBlockReason();
    if (blocked) { toast(blocked); return; }
    if (!state.openingStudy && !saveGameForStudy('openings')) return;
    stopOpeningDemo();
    const o = OPENINGS[state.openingIdx] || OPENINGS[0];
    setGameMode('hvh');
    startNewLocalGame(START_FEN, true);
    state.openingStudy = true;
    state.openingPly = 0;
    syncOpeningDetail();
    let step = 0;
    state.openingTimer = setInterval(() => {
      if (step >= o.uci.length) { stopOpeningDemo(); return; }
      recordClockSnapshot(); const entry = state.engine.moveUci(o.uci[step++]);
      state.openingPly = step;
      state.viewPly = state.engine.history.length;
      syncOpeningDetail();
      if (entry) { state.lastMove = entry.move; audio.play('move'); renderAll(entry.move); }
    }, 450);
  });
  document.getElementById('btn-op-playpos')?.addEventListener('click', () => {
    const blocked = studyBlockReason();
    if (blocked) { toast(blocked); return; }
    stopOpeningDemo();
    const o = OPENINGS[state.openingIdx] || OPENINGS[0];
    setGameMode('hvh');
    // Jogar desta posicao assume a posicao como partida: nao restaura
    // a partida guardada ao sair da aba.
    startNewLocalGame(START_FEN);
    for (const uci of o.uci) {
      recordClockSnapshot(); const entry = state.engine.moveUci(uci);
      if (entry) state.lastMove = entry.move;
    }
    state.openingPly = o.uci.length;
    state.viewPly = state.engine.history.length;
    syncOpeningDetail();
    renderAll();
    toast('Posição da abertura carregada. Bom jogo!');
  });

  // ---------- Puzzles ----------
  function loadPuzzle() {
    const arr = PUZZLES[state.puzzleCat] || PUZZLES.m1;
    const puz = arr[state.puzzleIdx % arr.length];
    setGameMode('hvh');
    startNewLocalGame(puz.fen, true);
    state.puzzle = { active: true, side: state.engine.turn, mateIn: puz.mate, movesLeft: puz.mate, solved: false, solution: puz.solution || [] };
    state.flipped = state.engine.turn === 'b';
    const title = document.getElementById('puz-title');
    const turn = document.getElementById('puz-turn');
    const fb = document.getElementById('puz-feedback');
    if (title) title.textContent = puz.title;
    if (turn) turn.textContent = state.engine.turn === 'w' ? 'Brancas' : 'Pretas';
    if (fb) fb.textContent = `Encontre o lance para mate em ${puz.mate}!`;
    renderAll();
  }

  // Garante puzzle carregado (e partida guardada) antes de dica/solucao:
  // sem isso a dica caia no fallback da IA sobre a partida em curso.
  function ensurePuzzleLoaded() {
    if (state.puzzle.active && (state.puzzle.solution || []).length) return true;
    const blocked = studyBlockReason();
    if (blocked) { toast(blocked); return false; }
    if (!state.savedGame) saveGameForStudy('puzzles');
    loadPuzzle();
    return true;
  }

  document.querySelectorAll('.pcat-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const blocked = studyBlockReason();
      if (blocked && !state.puzzle.active) { toast(blocked); return; }
      if (!state.puzzle.active && !state.savedGame) saveGameForStudy('puzzles');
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
    if (!ensurePuzzleLoaded()) return;
    const sol = state.puzzle.solution || [];
    const played = state.engine.history.map(h => state.engine.moveToUci(h.move));
    const hintUci = played.every((u, i) => sol[i] === u) ? sol[played.length] : null;
    const move = hintUci
      ? state.engine.legalMoves().find(m => state.engine.moveToUci(m) === hintUci)
      : bestAIMove(state.engine, 3, { timeBudgetMs: 400 });
    if (move) { state.hintSq = { from: move.from, to: move.to }; renderAll(); }
  });
  document.getElementById('btn-puz-sol')?.addEventListener('click', () => {
    if (!ensurePuzzleLoaded()) return;
    const fb = document.getElementById('puz-feedback');
    if (fb) fb.textContent = 'Reproduzindo a solução…';
    const sol = [...(state.puzzle.solution || [])];
    loadPuzzle();
    state.puzzle.active = false;
    let solIdx = 0;
    const stepSol = () => {
      if (solIdx < sol.length) {
        recordClockSnapshot(); const entry = state.engine.moveUci(sol[solIdx++]);
        state.viewPly = state.engine.history.length;
        if (entry) { state.lastMove = entry.move; renderAll(entry.move); }
        state.aiTimer = setTimeout(stepSol, 650);
        return;
      }
      if (state.engine.status().state === 'mate') {
        if (fb) fb.textContent = 'Solução reproduzida: xeque-mate.';
        return;
      }
      const move = bestAIMove(state.engine, 4, { timeBudgetMs: 600 });
      if (!move) return;
      recordClockSnapshot();
      state.engine.move(move);
      state.viewPly = state.engine.history.length;
      state.lastMove = move;
      renderAll(move);
      state.aiTimer = setTimeout(stepSol, 650);
    };
    stepSol();
  });
  document.getElementById('btn-puz-retry')?.addEventListener('click', () => { if (ensurePuzzleLoaded()) loadPuzzle(); });
  document.getElementById('btn-puz-next')?.addEventListener('click', () => { if (!ensurePuzzleLoaded()) return; state.puzzleIdx++; loadPuzzle(); });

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
  function renderAnalysis() {
    const panel = document.getElementById('analysis-panel');
    const summary = document.getElementById('analysis-summary');
    const graph = document.getElementById('analysis-graph');
    const movesEl = document.getElementById('analysis-moves');
    if (!panel || !summary || !graph || !movesEl) return;
    const hist = state.engine.history;
    const snaps = state.engine.snapshots;
    if (!hist.length || snaps.length < 2) {
      panel.hidden = false;
      summary.textContent = 'Jogue alguns lances antes de analisar.';
      graph.innerHTML = ''; movesEl.innerHTML = '';
      return;
    }
    const evals = snaps.map(fen => evalEng(new ChessEngine(fen)));
    const onlyErrors = document.getElementById('only-errors')?.checked;
    let errors = 0, blunders = 0;
    const rows = hist.map((h, i) => {
      const before = evals[i], after = evals[i + 1];
      const moverWhite = i % 2 === 0;
      const loss = Math.max(0, moverWhite ? before - after : after - before);
      const label = loss >= 300 ? 'capivarada' : loss >= 150 ? 'erro' : loss >= 60 ? 'imprecisão' : 'bom';
      if (label === 'erro') errors++;
      if (label === 'capivarada') blunders++;
      return { i, san: h.san, loss, label, after };
    });
    panel.hidden = false;
    summary.textContent = `${hist.length} lances analisados · ${errors} erro(s) · ${blunders} capivarada(s). Avaliação final ${(evals.at(-1) / 100).toFixed(2)} (positivo = brancas).`;
    const maxAbs = Math.max(300, ...evals.map(v => Math.abs(v)));
    graph.innerHTML = evals.map(v => {
      const h = Math.max(4, Math.round(Math.abs(v) / maxAbs * 100));
      return `<div title="${(v / 100).toFixed(2)}" style="height:${h}%" class="w-2 shrink-0 ${v >= 0 ? 'bg-slate-100 border border-slate-400' : 'bg-slate-800'}"></div>`;
    }).join('');
    const visible = onlyErrors ? rows.filter(r => r.label === 'erro' || r.label === 'capivarada') : rows;
    movesEl.innerHTML = visible.length
      ? visible.map(r => `<div class="flex justify-between py-0.5 border-b border-slate-500/20"><span>${Math.floor(r.i / 2) + 1}${r.i % 2 ? '…' : '.'} ${sanToPtBr(r.san)}</span><span>${r.label}${r.loss ? ` (−${(r.loss / 100).toFixed(2)})` : ''}</span></div>`).join('')
      : '<p class="py-2 opacity-70">Nenhum erro ou capivarada nesta partida. 👏</p>';
  }

  function reviewWithProfessor() {
    const status = state.engine.status();
    const ended = Boolean(state.flagWinner || state.online.result || ['mate', 'stale', 'draw'].includes(status.state));
    const output = document.getElementById('professor-feedback');
    if (!ended) {
      const msg = 'Termine a partida para analisar com o Professor. Ele não interrompe partidas em andamento; a revisão fica disponível no final.';
      if (output) output.textContent = msg;
      toast(msg);
      return;
    }
    renderAnalysis();
    const snapshots = state.engine.snapshots;
    const evaluations = snapshots.map(fen => evalEng(new ChessEngine(fen)));
    const findings = state.engine.history.map((move, i) => {
      const loss = i % 2 === 0 ? evaluations[i] - evaluations[i + 1] : evaluations[i + 1] - evaluations[i];
      return { move: i + 1, san: move.san, loss };
    }).filter(item => item.loss >= 100).sort((a, b) => b.loss - a.loss).slice(0, 3);
    if (output) output.textContent = findings.length
      ? 'Professor · revisão pós-partida: ' + findings.map(item => `No lance ${item.move} (${item.san}), houve uma perda aproximada de ${(item.loss / 100).toFixed(1)} peões. Revise as ameaças do adversário e procure uma alternativa que desenvolva ou proteja uma peça.`).join(' ')
      : 'Professor · revisão pós-partida: boa consistência! A avaliação local não encontrou erros grandes. Revise ainda assim as ameaças antes de cada lance.';
  }

  document.getElementById('btn-analyze')?.addEventListener('click', renderAnalysis);
  document.getElementById('btn-professor-review')?.addEventListener('click', reviewWithProfessor);
  document.getElementById('only-errors')?.addEventListener('change', () => {
    if (!document.getElementById('analysis-panel')?.hidden) renderAnalysis();
  });
  document.getElementById('btn-copy-pgn')?.addEventListener('click', async () => {
    try { await navigator.clipboard?.writeText(buildPGN()); toast('PGN copiado.'); } catch {}
  });
  document.getElementById('save-pgn')?.addEventListener('click', () => {
    const blob = new Blob([buildPGN()], { type: 'application/x-chess-pgn;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'xadrez-vetorial-9.6.pgn';
    a.click();
    URL.revokeObjectURL(a.href);
  });

  // ---------- Controles de animação & cabeçalho ----------
  document.getElementById('select-speed')?.addEventListener('change', (e) => {
    state.animMs = Number(e.target.value) || 0;
    document.documentElement.style.setProperty('--anim-ms', `${state.animMs}ms`);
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
    setGameMode('hvh');
    startNewLocalGame(START_FEN);
    let i = 0;
    stopOpeningDemo();
    state.openingTimer = setInterval(() => {
      if (i >= sample.length) { stopOpeningDemo(); return; }
      recordClockSnapshot(); const entry = state.engine.moveUci(sample[i++]);
      state.viewPly = state.engine.history.length;
      if (entry) { state.lastMove = entry.move; audio.play('move'); renderAll(entry.move); }
    }, Math.max(220, state.animMs + 140));
  });
  document.getElementById('first-move-hint-close')?.addEventListener('click', () => {
    state.firstMoveHintDismissed = true;
    safeStorage.write('xv-first-move-hint-dismissed', true);
    renderAll();
  });
  document.getElementById('btn-flip')?.addEventListener('click', () => {
    state.flipped = !state.flipped;
    renderAll();
  });
  document.getElementById('btn-undo')?.addEventListener('click', () => {
    if (state.gameMode === 'online') { toast('Desfazer indisponível em sala online.'); return; }
    if (state.academy.active) { undoAcademyMove(); return; }
    clearAITimer();
    if (!state.engine.undo()) return;
    restoreClockSnapshot();
    if (state.gameMode === 'hva' && state.engine.turn !== getHumanColor() && state.engine.history.length) {
      state.engine.undo();
      restoreClockSnapshot();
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
      document.body.style.removeProperty('--sq-light');
      document.body.style.removeProperty('--sq-dark');
      document.querySelectorAll('.btheme-btn').forEach(b => {
        const active = b === btn;
        b.classList.toggle('bg-emerald-600', active);
        b.classList.toggle('text-white', active);
      });
    });
  });

  document.getElementById('color-light')?.addEventListener('input', (e) => {
    document.body.style.setProperty('--sq-light', e.target.value);
  });
  document.getElementById('color-dark')?.addEventListener('input', (e) => {
    document.body.style.setProperty('--sq-dark', e.target.value);
  });

  document.getElementById('cancel-premove')?.addEventListener('click', () => {
    if (state.premove || state.premoveSel) toast('Pré-lance cancelado.');
    state.premove = null;
    state.premoveSel = null;
  });

  // Arrastar peças (mouse/toque): pressionar na origem, soltar no destino.
  if (stage) {
    let dragFrom = null, dragMoved = false, downXY = null;
    const pointToRC = (ev) => {
      const rect = stage.getBoundingClientRect();
      const vc = Math.floor(((ev.clientX - rect.left) / rect.width) * 8);
      const vr = Math.floor(((ev.clientY - rect.top) / rect.height) * 8);
      if (vc < 0 || vc > 7 || vr < 0 || vr > 7) return null;
      return { r: state.flipped ? 7 - vr : vr, c: state.flipped ? 7 - vc : vc };
    };
    stage.addEventListener('pointerdown', (ev) => {
      if (ev.button !== undefined && ev.button !== 0) return;
      if (document.getElementById('arrow-tool')?.getAttribute('aria-pressed') === 'true') return;
      dragFrom = pointToRC(ev);
      downXY = { x: ev.clientX, y: ev.clientY };
      dragMoved = false;
    });
    stage.addEventListener('pointermove', (ev) => {
      if (downXY && Math.hypot(ev.clientX - downXY.x, ev.clientY - downXY.y) > 12) dragMoved = true;
    });
    stage.addEventListener('pointerup', (ev) => {
      const to = pointToRC(ev);
      if (dragFrom && dragMoved && to && (to.r !== dragFrom.r || to.c !== dragFrom.c)) {
        state.suppressClickUntil = Date.now() + 350;
        const from = dragFrom;
        dragFrom = null; downXY = null; dragMoved = false;
        state.suppressClickUntil = 0;
        handleSquareClick(from.r, from.c);
        handleSquareClick(to.r, to.c);
        state.suppressClickUntil = Date.now() + 350;
        return;
      }
      dragFrom = null; downXY = null; dragMoved = false;
    });
    stage.addEventListener('pointercancel', () => { dragFrom = null; downXY = null; dragMoved = false; });
  }

  // Restaurar sessao online (reconexao apos recarregar)
  try {
    const saved = JSON.parse(sessionStorage.getItem('xv-online') || 'null');
    if (saved?.roomCode && saved?.token) {
      state.online.roomCode = saved.roomCode;
      state.online.token = saved.token;
      state.online.color = saved.color || null;
      const inp = document.getElementById('input-room');
      if (inp) inp.value = saved.roomCode;
      setOnlineStatus(`Sala ${saved.roomCode} salva — clique em Entrar para reconectar`);
    }
  } catch {}

  syncTimePreset();
  renderAcademyList();
  renderOpeningsList();
  syncOpeningDetail();
  syncBotPreview();
  syncOnlineButtons();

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
