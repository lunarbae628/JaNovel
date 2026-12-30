import assert from 'node:assert/strict';
import test from 'node:test';
import {paginateEssay} from '../src/essay-pdf.js';

test('keeps headings and body together across pages and preserves long Korean text', () => {
  const text = '가나다라마바사아자차카타파하'.repeat(200);
  const pages = paginateEssay([{number: 1, prompt: '지원 동기', text}], value => [...value].length * 13);
  assert(pages.length > 1);
  assert.equal(pages[0].sections[0].number, 1);
  assert.equal(pages.flatMap(page => page.sections).flatMap(section => section.lines).join(''), text);
  assert(pages.every(page => page.sections.every(section => section.lines.length)));
});

test('keeps empty answers and authored paragraph breaks', () => {
  const pages = paginateEssay([
    {number: 1, prompt: '지원 동기', text: '처음\n\n그다음'},
    {number: 2, prompt: '입사 후 목표', text: ''},
  ], value => value.length * 10);
  assert.deepEqual(pages[0].sections.map(section => section.lines), [['처음', '', '그다음'], ['']]);
});

test('1,000자 내외의 답변 세 개는 A4 두 쪽에 원문과 문단을 유지한다', () => {
  const text = Array(4).fill('지원자의 경험을 토대로 고객이 겪는 불편을 해결했습니다. '.repeat(8).trim()).join('\n\n');
  const sections = ['지원 동기', '직무 역량', '협업 경험'].map((prompt, i) => ({number:i+1, prompt, text}));
  const pages = paginateEssay(sections, value => [...value].reduce((sum, ch) => sum + (ch === ' ' ? 4 : 13), 0));
  assert.equal(pages.length, 2);
  for (const {number} of sections) {
    const parts = pages.flatMap(page => page.sections).filter(item => item.number === number);
    assert.equal(parts.flatMap(part => part.lines).join(''), text.replaceAll('\n',''));
    assert.equal(parts.flatMap(part => part.lines).filter(line => line === '').length, 3);
    assert.equal(parts.filter(part => part.heading.length > 0).length, 1);
  }
});

test('문항만으로 한 쪽을 넘겨도 문서 제목만 남기거나 질문을 잘라내지 않는다', () => {
  const prompt = '가'.repeat(2000);
  const pages = paginateEssay([{number:1, prompt, text:'제출한 본문'}], value=>value.length*16);
  assert.ok(pages[0].sections.length);
  const parts = pages.flatMap(page=>page.sections);
  assert.equal(parts.flatMap(section=>section.heading).join(''), 'Q1. '+prompt);
  assert.ok(parts.every(part=>part.heading.length<=40));
  assert.deepEqual(parts.at(-1).lines,['제출한 본문']);
});

test('쪽 마지막에 남은 한두 줄에는 다음 문항을 시작하지 않는다', () => {
  const pages=paginateEssay([
    {number:1,prompt:'첫째',text:Array(32).fill('지원 동기').join('\n')},
    {number:2,prompt:'둘째',text:'첫 단락\n둘째 단락\n셋째 단락'},
  ],value=>value.length*14);
  assert.deepEqual(pages.map(page=>page.sections.map(section=>section.number)),[[1],[2]]);
});
