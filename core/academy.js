import { ChessEngine, START_FEN } from './chess-core.js';

const rows = [
  ['Primeiros princípios: centro e desenvolvimento','Fundamentos','Controle o centro, desenvolva cavalos e bispos e proteja o rei.','e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 d2d3 d7d6 e1g1 g8f6'],
  ['Abertura Italiana: plano Giuoco Piano','Aberturas','O bispo em c4 pressiona f7. Prepare d3, roque e coordene as torres.','e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d3 d7d6 e1g1 e8g8'],
  ['Ruy López: pressão sobre o cavalo','Aberturas','O bispo b5 pressiona o defensor de e5. Recuar para a4 mantém a tensão.','e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3'],
  ['Gambito da Dama: tensão central','Aberturas','O peão c4 desafia o centro preto. Desenvolva sem perder tempos.','d2d4 d7d5 c2c4 e7e6 b1c3 g8f6 c1g5 f8e7 e2e3 e8g8 g1f3'],
  ['Defesa Siciliana: maioria central','Aberturas','As pretas atacam o centro pelo flanco. Aprenda a desenvolver com tempo.','e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6'],
  ['Defesa Francesa: cadeia de peões','Aberturas','O avanço e5 ganha espaço, mas exige sustentação de d4.','e2e4 e7e6 d2d4 d7d5 e4e5 c7c5 c2c3 b8c6 g1f3'],
  ['Caro-Kann: estrutura sólida','Aberturas','As pretas constroem uma estrutura resistente. Desenvolva antes de iniciar o ataque.','e2e4 c7c6 d2d4 d7d5 e4e5 c8f5 g1f3 e7e6 f1e2'],
  ['Sistema London: desenvolvimento harmônico','Aberturas','O bispo sai antes de e3 e apoia o controle de e5.','d2d4 d7d5 g1f3 g8f6 c1f4 e7e6 e2e3 c7c5 c2c3 b8c6'],
  ['Roque: segurança do rei','Fundamentos','Tire o rei do centro e conecte as torres.','e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 e1g1 g8f6'],
  ['Peões: casas fortes e apoio','Estratégia','Peões controlam casas e criam bases para as peças. Evite avanços sem suporte.','e2e4 e7e5 d2d4 e5d4 d1d4 b8c6 d4e3 g8f6'],
  ['Cavalos: postos avançados','Estratégia','Um cavalo centralizado pode atacar várias casas e criar ameaças duplas.','e2e4 e7e5 g1f3 b8c6 f3e5 c6e5 d2d4'],
  ['Bispos: diagonais abertas','Estratégia','Bispos precisam de diagonais livres. Observe como os peões limitam seu alcance.','d2d4 d7d5 c1f4 g8f6 e2e3 c8f5 f1d3'],
  ['Torres: colunas abertas','Estratégia','Torres ganham força em colunas abertas e semiabertas.','e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1'],
  ['Dama: atividade sem exposição','Estratégia','Desenvolva as peças menores antes de expor a dama a ataques com tempo.','e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4 d8f6'],
  ['Trocas: conte o material','Estratégia','Antes de trocar, compare o valor das peças e a estrutura de peões resultante.','e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5c6 d7c6'],
  ['Tática: cravada e peça indefesa','Tática','Procure peças alinhadas com o rei ou a dama e identifique defensores insuficientes.','e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6'],
  ['Tática: ataque duplo','Tática','Um lance pode criar duas ameaças simultâneas. Verifique xeques e ataques à dama.','e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4'],
  ['Final: atividade do rei','Finais','No final, o rei se torna uma peça ativa. Centralize-o e apoie os peões passados.','e2e4 e7e5 g1f3 b8c6 f1c4 f8c5'],
  ['Final: peão passado','Finais','Crie um peão passado, avance com apoio do rei e calcule a corrida de promoção.','e2e4 e7e5 d2d4 e5d4 d1d4 b8c6 d4e3'],
  ['Revisão: plano completo de abertura','Revisão','Combine centro, desenvolvimento, segurança do rei e coordenação das torres.','e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d3 d7d6 e1g1 e8g8']
];

export const ACADEMY_LESSONS = rows.map(([title, topic, intro, line]) => {
  const moves = line.split(/\s+/).map((uci, index) => ({
    uci,
    color: index % 2 === 0 ? 'w' : 'b',
    explanation: index % 2 === 0 ? intro : 'Resposta das pretas: observe como o adversário disputa o centro e desenvolve suas peças.'
  }));
  return { title, topic, intro, fen: START_FEN, moves };
});

export function validateAcademyLessons() {
  return ACADEMY_LESSONS.map(lesson => {
    const engine = new ChessEngine(lesson.fen);
    for (const step of lesson.moves) {
      const result = engine.moveUci(step.uci);
      if (!result) return { title: lesson.title, ok: false, invalidMove: step.uci };
    }
    return { title: lesson.title, ok: true, plies: lesson.moves.length };
  });
}
