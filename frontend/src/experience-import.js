import {experienceCategories, experienceFields} from './experiences.js';

export const importGuideSteps = [
  '프롬프트를 복사해요', '쓰던 AI에 붙여 넣어요', 'AI의 답을 복사해요', '붙여 넣고 남길 항목만 골라요',
];

export const importPrompt = `네가 기억하거나 이전 대화에서 알고 있는 나의 경력 정보를 최대한 넓게 찾아 아래 JSON 형식으로만 답해 줘.
이전 대화를 검색할 수 있으면 학교·수업·동아리·아르바이트·인턴·회사·대외활동·봉사·공모전·사이드 프로젝트·자격증·수상·기술 같은 주제로 나눠 여러 번 찾아 줘.
작아 보이는 경험도 넣어 줘. 고르는 건 내가 할게.
내가 확인해 준 사실만 포함해. 경험, 프로젝트, 학력, 기술, 자격증, 수상 중 하나로 분류해.
category는 분류, title은 제목(200자), organization은 기관(200자), period는 기간(100자)이야.
경험·프로젝트에는 situation(상황, 1,000자), task(역할·과제, 1,000자), action(행동, 3,000자), result(결과, 1,000자)를 써 줘.
학력·기술·자격증·수상에는 content(내용, 4,000자)를 써 줘. 해당 분류에 없는 칸은 포함하지 마.
제목과 분류를 정할 수 없는 항목은 빼고, 나머지 칸은 모르면 빈 문자열로 둬.
확실하지 않은 기간과 수치는 지어내지 말고 빈 문자열로 둬. 서로 다른 경험은 합치지 말고 나눠서 최대 100개까지 담아 줘.
아래는 형식 예시야. 예시 자체는 내 경력에 넣지 마.
{"items":[{"category":"프로젝트","title":"팀 문서 검색 개선","organization":"","period":"","situation":"","task":"백엔드 개발","action":"문서 검색을 구현했다.","result":""}]}`;

const categories = new Map(experienceCategories.flatMap(([key,label]) => [[key,key],[label,key]]));
function readRows(text) {
  let start = 0, depth = 0, inString = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (char === '\\') i++;
      else if (char === '"') inString = false;
    } else if (char === '[' || char === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (depth && char === '"') {
      inString = true;
    } else if (depth && (char === ']' || char === '}')) {
      if (--depth > 0) continue;
      try {
        const value = JSON.parse(text.slice(start, i+1));
        const rows = Array.isArray(value) ? value : value.items;
        if (Array.isArray(rows)) return rows;
      } catch { /* [경력 요약] 같은 머리말 뒤의 JSON을 계속 찾는다. */ }
    }
  }
}

export function parseImport(text) {
  const block = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const source = block ? block[1] : text;
  let rows = readRows(source);
  // 일부 Markdown 복사본은 줄바꿈과 들여쓰기를 텍스트로 넣는다. 정상 JSON을 먼저 읽어 원문을 보존한다.
  if (!rows && /\\\r?\n[ \t]*&#x20;/i.test(source)) {
    const restored = source.replace(/\\(?=\r?\n)/g, '')
      .replace(/^(?:[ \t]|&#x20;)+/gim, ' ')
      .replace(/(\\+)~/g, (_, slashes) => slashes.slice(0, slashes.length - slashes.length % 2) + '~');
    rows = readRows(restored);
  }
  if (!rows) return {items:[], skipped:0, error:'형식을 읽지 못했어요. AI 답을 그대로 붙여 넣어 주세요.'};

  const items = [];
  for (const row of rows) {
    const category = categories.get(typeof row?.category === 'string' && row.category.trim());
    if (!category || typeof row.title !== 'string' || !row.title.trim()) continue;
    const item = {clientId:'exp-' + crypto.randomUUID(), category, truncated:false};
    let invalid = false;
    const fields = experienceFields(category);
    const legacy = fields.some(([key]) => key === 'action') && !['situation', 'task', 'action'].some(key => key in row);
    let values = legacy ? {...row, task:row.role, action:row.content} : row;
    if (fields.some(([key]) => key === 'content') && !['situation','task','action'].some(key => key in row)) {
      const text = key => typeof row[key] === 'string' ? row[key].trim() : '';
      const content = [text('content'), text('role') && '역할: ' + text('role'),
        text('result') && '결과: ' + text('result')].filter(Boolean).join('\n');
      values = {...row, content};
    }
    for (const [key,,max] of fields) {
      const value = typeof values[key] === 'string' ? values[key].trim() : '';
      if (value.includes('\0')) invalid = true;
      if (value.length > max) item.truncated = true;
      item[key] = value.slice(0,max).replace(/[\uD800-\uDBFF]$/u, '');
    }
    if (!invalid) items.push(item);
  }
  return {items, skipped:rows.length-items.length, error:''};
}

export function needsCheck(item) {
  return Boolean(item.period || experienceFields(item.category).slice(3).some(([key]) => /\d/.test(item[key] ?? '')));
}

export const normalizedTitle = title => title.replace(/\s+/g, '').toLowerCase();
export function isDuplicate(item, existing) {
  return existing.some(row => row.category === item.category && normalizedTitle(row.title) === normalizedTitle(item.title));
}

export function shouldShowExperienceIntro({items, isPending, isError}, preferences) {
  return !isPending && !isError && items?.length === 0 && !preferences.contextIntroClosed;
}
