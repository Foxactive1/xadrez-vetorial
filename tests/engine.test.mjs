import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChessEngine, START_FEN, bestAIMove, evalEng, OPENINGS, PUZZLES, random960, validateFen } from '../core/chess-core.js';
import { getPieceSVG, UNICODE } from '../core/board-ui.js';

const perft = (e, d) => d === 0 ? 1 : e.legalMoves().reduce((s, m) => {
  const c = e.clone(); c.applyRaw(m); return s + perft(c, d - 1);
}, 0);
const play = (e, ucis) => { for (const u of ucis) assert.ok(e.moveUci(u), `lance ilegal: ${u} em ${e.toFen()}`); return e; };

test('perft posição inicial 20/400/8902', () => {
  assert.equal(perft(new ChessEngine(), 1), 20);
  assert.equal(perft(new ChessEngine(), 2), 400);
  assert.equal(perft(new ChessEngine(), 3), 8902);
});

test('cavalo/bispo/torre/dama/rei mudam de coluna (regressão)', () => {
  const e = play(new ChessEngine(), ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6']);
  assert.deepEqual(e.history.map(h => h.san), ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']);
});

test('roque curto e longo', () => {
  const e = play(new ChessEngine(), ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'f8c5', 'e1g1']);
  assert.equal(e.history.at(-1).san, 'O-O');
  assert.equal(e.board[7][6], 'wK'); assert.equal(e.board[7][5], 'wR');
  const q = play(new ChessEngine(), ['d2d4', 'd7d5', 'b1c3', 'b8c6', 'c1f4', 'c8f5', 'd1d2', 'd8d7', 'e1c1']);
  assert.equal(q.history.at(-1).san, 'O-O-O');
  assert.equal(q.board[7][2], 'wK'); assert.equal(q.board[7][3], 'wR');
});

test('roque proibido atravessando xeque', () => {
  const e = new ChessEngine('4k3/8/8/8/8/8/5r2/4K2R w K - 0 1');
  assert.ok(!e.legalMoves().some(m => m.castle));
});

test('Chess960: posições válidas e roque rei->torre via UCI', () => {
  for (let i = 0; i < 100; i++) {
    const fen = random960();
    assert.equal(validateFen(fen).ok, true, fen);
    const back = fen.split('/')[7].split(' ')[0];
    assert.ok(back.indexOf('R') < back.indexOf('K') && back.indexOf('K') < back.lastIndexOf('R'), fen);
  }
  const e = new ChessEngine('6k1/8/8/8/8/8/8/3KR3 w E - 0 1');
  assert.ok(e.moveUci('d1e1'), 'roque 960 rei captura a própria torre');
  assert.equal(e.board[7][6], 'wK'); assert.equal(e.board[7][5], 'wR');
});

test('en passant e promoção com captura', () => {
  const e = play(new ChessEngine(), ['e2e4', 'a7a6', 'e4e5', 'd7d5', 'e5d6']);
  assert.equal(e.history.at(-1).san, 'exd6');
  assert.equal(e.board[3][3], null);
  const p = new ChessEngine('1r2k3/P7/8/8/8/8/8/4K3 w - - 0 1');
  assert.ok(p.moveUci('a7b8n'));
  assert.equal(p.board[0][1], 'wN');
  assert.equal(p.history.at(-1).san, 'axb8=N');
});

test('xeque-mate, afogamento e empates', () => {
  const mate = play(new ChessEngine(), ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
  assert.equal(mate.status().state, 'mate');
  assert.equal(mate.status().winner, 'b');
  assert.equal(new ChessEngine('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').status().state, 'stale');
  assert.equal(new ChessEngine('8/8/4k3/8/8/3NK3/8/8 w - - 0 1').status().reason, 'insufficient-material');
  const rep = play(new ChessEngine(), ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']);
  assert.equal(rep.status().reason, 'threefold-repetition');
});

test('desfazer restaura FEN e histórico', () => {
  const e = play(new ChessEngine(), ['e2e4', 'e7e5']);
  e.undo();
  assert.equal(e.turn, 'b');
  assert.equal(e.history.length, 1);
  e.undo();
  assert.equal(e.toFen(), START_FEN);
});

test('validateFen rejeita lixo e posição ilegal', () => {
  assert.equal(validateFen('lixo').ok, false);
  assert.equal(validateFen('8/8/8/8/8/8/8/8 w - - 0 1').ok, false);
  assert.equal(validateFen(START_FEN).ok, true);
});

test('todas as aberturas são jogáveis', () => {
  assert.ok(OPENINGS.length >= 20);
  for (const o of OPENINGS) play(new ChessEngine(), o.uci);
});

function mateIn(e, n) {
  for (const m of e.legalMoves()) {
    const c = e.clone(); c.applyRaw(m);
    const replies = c.legalMoves();
    if (!replies.length && c.inCheck(c.turn)) return true;
    if (n > 1 && replies.length && replies.every(r => { const d = c.clone(); d.applyRaw(r); return mateIn(d, n - 1); })) return true;
  }
  return false;
}

test('puzzles mate em 1/2/3 são verdadeiros', () => {
  for (const cat of ['m1', 'm2', 'm3']) {
    for (const pz of PUZZLES[cat]) assert.ok(mateIn(new ChessEngine(pz.fen), pz.mate), pz.title);
  }
});

test('linhas de solução dos puzzles dão mate', () => {
  for (const arr of Object.values(PUZZLES)) {
    for (const pz of arr) {
      const e = play(new ChessEngine(pz.fen), pz.solution);
      assert.equal(e.status().state, 'mate', pz.title);
    }
  }
});

test('IA acha mate em 1 e não entrega a dama de graça', () => {
  const e = new ChessEngine('6k1/5ppp/8/8/8/8/5PPP/3Q2K1 w - - 0 1');
  const m = bestAIMove(e, 2, { timeBudgetMs: 800 });
  e.move(m);
  assert.equal(e.status().state, 'mate');
  assert.ok(Number.isFinite(evalEng(new ChessEngine())));
});

test('SVG de peças em todos os estilos', () => {
  for (const style of ['staunton', 'ivory', 'obsidian', 'bronze', 'sapphire', 'gold', 'ice', 'neon', 'mono', 'minimal', 'outline']) {
    for (const code of Object.keys(UNICODE)) {
      assert.ok(getPieceSVG(code, style).includes('<svg'), `${style} ${code}`);
    }
  }
});
