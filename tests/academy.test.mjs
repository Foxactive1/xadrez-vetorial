import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACADEMY_LESSONS, validateAcademyLessons } from '../core/academy.js';

test('academia tem trilha variada e todas as sequências são legais', () => {
  assert.ok(ACADEMY_LESSONS.length >= 18);
  const results = validateAcademyLessons();
  assert.equal(results.length, ACADEMY_LESSONS.length);
  assert.ok(results.every(result => result.ok), JSON.stringify(results.filter(result => !result.ok)));
});

test('cada aula começa com brancas e alterna as cores corretamente', () => {
  for (const lesson of ACADEMY_LESSONS) {
    assert.equal(lesson.moves[0].color, 'w', lesson.title);
    lesson.moves.forEach((move, index) => assert.equal(move.color, index % 2 ? 'b' : 'w', lesson.title));
  }
});
