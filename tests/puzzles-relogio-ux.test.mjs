import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clockPausedForStudy, shouldTickClock } from '../core/controller.js';
import { arrowEndpoints } from '../core/board-ui.js';
import { ChessEngine, OPENINGS, PUZZLES } from '../core/chess-core.js';

const root = new URL('..', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');

test('relogio: pausa nas abas de estudo, retoma no jogo', () => {
  for (const tab of ['openings', 'puzzles', 'config', 'academy']) {
    assert.equal(clockPausedForStudy(tab), true, tab);
  }
  for (const tab of ['modes', 'history']) {
    assert.equal(clockPausedForStudy(tab), false, tab);
  }
});

test('relogio: nao anda em puzzle, aula ou aba de estudo', () => {
  const base = {
    clockOn: true, clockStarted: true, paused: false, clockAutoPaused: false,
    flagWinner: null, gameMode: 'hva', puzzleActive: false, academyActive: false
  };
  assert.equal(shouldTickClock(base), true); // partida normal anda
  assert.equal(shouldTickClock({ ...base, puzzleActive: true }), false);
  assert.equal(shouldTickClock({ ...base, academyActive: true }), false);
  assert.equal(shouldTickClock({ ...base, clockAutoPaused: true }), false);
  assert.equal(shouldTickClock({ ...base, paused: true }), false); // pausa manual
  assert.equal(shouldTickClock({ ...base, clockStarted: false }), false);
  assert.equal(shouldTickClock({ ...base, gameMode: 'free' }), false);
  // fiacao: o intervalo do relogio usa o helper
  const src = read('core/controller.js');
  assert.match(src, /shouldTickClock\(\{ \.\.\.state, puzzleActive: state\.puzzle\.active, academyActive: state\.academy\.active \}\)/);
  assert.match(src, /state\.clockAutoPaused = clockPausedForStudy\(target\)/);
});

test('puzzles: abrir a aba carrega a posicao e guarda a partida', () => {
  const src = read('core/controller.js');
  const tabHandler = src.slice(src.indexOf("document.querySelectorAll('.side-tab')"), src.indexOf('// ---------- Modos de jogo'));
  // entrar em Puzzles salva a partida e carrega o puzzle
  assert.match(tabHandler, /target === 'puzzles'[^]*saveGameForStudy\('puzzles'\)\) loadPuzzle\(\)/);
  // sair de Puzzles/Aberturas restaura a partida guardada
  assert.match(tabHandler, /previous === 'puzzles' && target !== 'puzzles'[^]*restoreSavedGame\(\)/);
  assert.match(tabHandler, /previous === 'openings'[^]*restoreSavedGame\(\)/);
  // loadPuzzle monta o FEN do puzzle preservando o snapshot
  assert.match(src, /startNewLocalGame\(puz\.fen, true\)/);
  // dica/solucao garantem puzzle carregado antes (sem fallback sobre a partida)
  assert.match(src, /function ensurePuzzleLoaded\(\)/);
  assert.match(src, /btn-puz-hint'\)\?\.addEventListener\('click', \(\) => \{\s*\n\s*if \(!ensurePuzzleLoaded\(\)\) return;/);
});

test('puzzles: posicao e dica do mate em 1 sao a solucao, nao a partida', () => {
  const puz = PUZZLES.m1[0];
  const engine = new ChessEngine(puz.fen);
  // a dica aponta o primeiro lance da solucao e ele e mate
  const hint = engine.legalMoves().find(m => engine.moveToUci(m) === puz.solution[0]);
  assert.ok(hint, 'lance da solucao precisa ser legal na posicao do puzzle');
  engine.move(hint);
  assert.equal(engine.status().state, 'mate');
});

test('aberturas: Anterior/Proximo navegam os lances, nao a lista', () => {
  const src = read('core/controller.js');
  assert.match(src, /btn-op-prev'\)\?\.addEventListener\('click', \(\) => stepOpening\(-1\)\)/);
  assert.match(src, /btn-op-next'\)\?\.addEventListener\('click', \(\) => stepOpening\(1\)\)/);
  assert.ok(!src.includes('state.openingIdx = (state.openingIdx + 1)'), 'Proximo nao pode trocar de abertura');
  assert.ok(!src.includes('state.openingIdx = (state.openingIdx - 1'), 'Anterior nao pode trocar de abertura');
  // dados de lances existem para navegar
  for (const opening of OPENINGS) assert.ok(opening.uci.length >= 1, opening.name);
  const siciliana = OPENINGS.find(o => o.eco === 'B20');
  assert.deepEqual(siciliana.uci.slice(0, 2), ['e2e4', 'c7c5']);
});

test('seta: ponta recuada nao cobre a peca de destino', () => {
  // e2 -> e4 em coordenadas visuais (sem girar): de (vr=6,vc=4) para (vr=4,vc=4)
  const { x2, y2, tx, ty } = arrowEndpoints({ vr: 6, vc: 4 }, { vr: 4, vc: 4 });
  assert.ok(Math.hypot(tx - x2, ty - y2) >= 30, 'ponta precisa parar antes do centro');
  const diag = arrowEndpoints({ vr: 7, vc: 1 }, { vr: 5, vc: 2 }); // b1 -> c3
  assert.ok(Math.hypot(diag.tx - diag.x2, diag.ty - diag.y2) >= 30);
  const src = read('core/board-ui.js');
  assert.match(src, /stroke-width="10"/);
  assert.match(src, /rgba\(245,158,11,0\.55\)/); // semitransparente
  assert.ok(!src.includes('markerWidth="6"'), 'ponta antiga gigante removida');
});

test('textos: versao 9.6 unificada e sem Elo duplicado', () => {
  const html = read('index.html');
  const src = read('core/controller.js');
  assert.match(html, /<h1[^>]*>Xadrez Vetorial 9\.6<\/h1>/);
  assert.ok(!html.includes('9.1') && !src.includes('9.1'), 'nenhum resto da versao 9.1');
  assert.ok(!html.includes('IA Elo</span>'), 'card nao pode ler IA Elo + Elo 1200');
  assert.match(html, />Personalizada<\/span>/);
  assert.match(src, /`IA Elo \$\{state\.customElo\}`/); // preview: IA Elo 1200, uma vez
});

test('professor: feedback visivel durante a partida', () => {
  const src = read('core/controller.js');
  const fn = src.slice(src.indexOf('function reviewWithProfessor'), src.indexOf("getElementById('btn-analyze')"));
  assert.match(fn, /Termine a partida para analisar com o Professor/);
  assert.match(fn, /toast\(msg\)/);
});

test('mobile: compactacao, coordenadas maiores e dica inicial', () => {
  const html = read('index.html');
  const mobile = html.slice(html.indexOf('@media (max-width: 640px) {\n      header'));
  assert.match(mobile, /\.header-subtitle \{ display: none; \}/);
  assert.match(mobile, /\.player-bar \{ padding: 6px 10px !important; \}/);
  assert.match(mobile, /\.coord-rank, \.coord-file \{ font-size: 14px;/);
  assert.match(html, /id="first-move-hint"/);
  assert.match(html, /Toque numa peça e depois na casa de destino/);
  assert.match(html, /id="first-move-hint-close"/);
  assert.match(html, /id="op-ply"/);
});
