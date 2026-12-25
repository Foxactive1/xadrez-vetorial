import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  tournamentRoundLabel,
  sanToPtBr,
  pushClockSnapshot,
  popClockSnapshot,
  academyUndoCount,
  applyAcademyUndo,
} from '../core/controller.js';

const root = new URL('..', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');

test('campeonato: rotulo da fase pelo tamanho da chave', () => {
  assert.equal(tournamentRoundLabel(1), 'Final'); // 2 jogadores
  assert.equal(tournamentRoundLabel(2), 'Semifinais'); // 4 jogadores (regressao: era Quartas)
  assert.equal(tournamentRoundLabel(4), 'Quartas de final'); // 8 jogadores
  assert.equal(tournamentRoundLabel(8), 'Oitavas de final'); // 16 jogadores
  assert.equal(tournamentRoundLabel(16), 'Primeira fase'); // 32 jogadores
});

test('desfazer: snapshot do relogio restaura tempos anteriores ao lance', () => {
  const stack = [];
  // antes de 1.e4: 05:00/05:00, relogio parado
  pushClockSnapshot(stack, { w: 300, b: 300 }, false);
  // antes da resposta da IA: brancas ja gastaram tempo e relogio rodando
  pushClockSnapshot(stack, { w: 215, b: 300 }, true);
  // desfazer duplo (hva): volta primeiro ao estado pre-IA, depois ao inicial
  assert.deepEqual(popClockSnapshot(stack), { clocks: { w: 215, b: 300 }, started: true });
  assert.deepEqual(popClockSnapshot(stack), { clocks: { w: 300, b: 300 }, started: false });
  assert.equal(popClockSnapshot(stack), null); // pilha vazia nao quebra
  // snapshot e copia: mutar o relogio atual nao altera o guardado
  const clocks = { w: 100, b: 90 };
  pushClockSnapshot(stack, clocks, true);
  clocks.w = 1;
  assert.equal(popClockSnapshot(stack).clocks.w, 100);
});

test('desfazer: fiacao no controller restaura snapshot a cada lance desfeito', () => {
  const src = read('core/controller.js');
  const undo = src.slice(src.indexOf("getElementById('btn-undo')"));
  assert.match(undo.slice(0, 900), /engine\.undo\(\);\s*\n\s*restoreClockSnapshot\(\);/);
  assert.equal((undo.slice(0, 900).match(/restoreClockSnapshot\(\)/g) || []).length, 2);
  // snapshot gravado antes do lance no caminho principal
  assert.match(src, /recordClockSnapshot\(\);\s*\n\s*state\.engine\.move\(cand\);/);
});

test('coordenadas: tamanho, opacidade e cor oposta a casa', () => {
  const html = read('index.html');
  const base = html.match(/\.coord-rank, \.coord-file \{([^}]*)\}/);
  assert.ok(base, 'regra base das coordenadas');
  const size = Number(base[1].match(/font-size: (\d+)px/)[1]);
  assert.ok(size >= 12, `fonte da coordenada ${size}px < 12px`);
  assert.match(base[1], /opacity: 1;/);
  assert.match(html, /\.sq\.light \.coord-rank[^{]*\{[^}]*color-mix\(in srgb, var\(--sq-dark\)/);
  assert.match(html, /\.sq\.dark \.coord-rank[^{]*\{[^}]*color-mix\(in srgb, var\(--sq-light\)/);
});

test('notacao: exibicao pt-BR, PGN exportado continua SAN padrao', () => {
  assert.equal(sanToPtBr('Qa8#'), 'Da8#');
  assert.equal(sanToPtBr('Nf3'), 'Cf3');
  assert.equal(sanToPtBr('Nc6'), 'Cc6');
  assert.equal(sanToPtBr('Bb5'), 'Bb5');
  assert.equal(sanToPtBr('R1e2'), 'T1e2');
  assert.equal(sanToPtBr('Ke2'), 'Re2');
  assert.equal(sanToPtBr('exd6'), 'exd6'); // peao nao muda
  assert.equal(sanToPtBr('O-O'), 'O-O');
  assert.equal(sanToPtBr('axb8=N'), 'axb8=C');
  assert.equal(sanToPtBr('1.e4 c5 2.Nf3 d6 3.Bb5'), '1.e4 c5 2.Cf3 d6 3.Bb5');
  // buildPGN usa o SAN original, sem localizar (compatibilidade)
  const src = read('core/controller.js');
  const pgn = src.slice(src.indexOf('function buildPGN'), src.indexOf('// Fullscreen'));
  assert.ok(!pgn.includes('sanToPtBr'), 'PGN nao pode ser localizado');
  assert.match(pgn, /hist\[i\]\.san/);
});

test('vercelignore: servidor/testes fora do deploy estatico, front dentro', () => {
  const entries = read('.vercelignore')
    .split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  for (const expected of ['server.py', 'requirements.txt', 'tests/']) {
    assert.ok(entries.includes(expected), `.vercelignore sem ${expected}`);
  }
  for (const front of ['index.html', 'core/', 'core/controller.js']) {
    assert.ok(!entries.includes(front), `.vercelignore nao pode excluir ${front}`);
  }
});

test('academia: desfazer sincroniza ply e volta para a vez das brancas', () => {
  // inicio da aula: nada a desfazer
  assert.equal(academyUndoCount(0, 'w'), 0);
  // aluno jogou, resposta das pretas pendente (vez das pretas): volta 1
  assert.equal(academyUndoCount(1, 'b'), 1);
  // par completo (vez das brancas): volta pretas+brancas, nunca so as pretas
  assert.equal(academyUndoCount(2, 'w'), 2);
  assert.equal(academyUndoCount(6, 'w'), 2);
  // aula concluida com lance final das brancas (vez das pretas): volta 1
  assert.equal(academyUndoCount(5, 'b'), 1);

  const academy = { active: true, index: 0, ply: 4, done: true, replyTimer: null };
  applyAcademyUndo(academy, 2);
  assert.equal(academy.ply, 2); // seta volta ao lance esperado das brancas
  assert.equal(academy.done, false); // aula reabre ao desfazer o fim
  applyAcademyUndo(academy, 0);
  assert.equal(academy.ply, 2); // sem desfazer, sem mudanca
  applyAcademyUndo(academy, 99);
  assert.equal(academy.ply, 0); // nunca negativo
});

test('academia: fiacao do desfazer cancela timer e sincroniza progresso', () => {
  const src = read('core/controller.js');
  const undo = src.slice(src.indexOf("getElementById('btn-undo')"));
  assert.match(undo.slice(0, 400), /state\.academy\.active\) \{ undoAcademyMove\(\); return; \}/);
  const fn = src.slice(src.indexOf('function undoAcademyMove'), src.indexOf('function renderAcademyList'));
  assert.match(fn, /clearTimeout\(state\.academy\.replyTimer\)/);
  assert.match(fn, /academyUndoCount\(state\.academy\.ply, state\.engine\.turn\)/);
  assert.match(fn, /applyAcademyUndo\(state\.academy, undone\)/);
  assert.match(fn, /restoreClockSnapshot\(\)/);
  // resposta das pretas grava snapshot do relogio como os demais lances
  assert.match(src, /if \(reply\?\.color === 'b'\) recordClockSnapshot\(\);/);
});
