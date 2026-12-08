import {contextCategories, contextFields} from './context-items.js';

export const importGuideSteps = [
  '프롬프트를 복사해요', '쓰던 AI에 붙여 넣어요', 'AI의 답을 복사해요', '붙여 넣고 남길 항목만 골라요',
];

export const importPrompt = `네가 기억하거나 이전 대화에서 알고 있는 나의 경력 정보를 아래 JSON 형식으로만 답해 줘.
내가 확인해 준 사실만 포함해. 경험, 프로젝트, 학력, 기술, 자격증, 수상, 문체 선호, 희망 직무 중 하나로 분류해.
category는 분류, title은 짧은 제목, organization은 기관, period는 기간, role은 역할, content는 내가 한 일이나 기술, result는 결과야.
제목과 분류를 정할 수 없는 항목은 빼고, 나머지 필드는 모르면 빈 문자열로 둬.
건강·가족·연애·종교·정치·금융·연락처는 넣지 마.
확실하지 않은 기간과 수치는 지어내지 말고 빈 문자열로 둬. 서로 다른 경험은 나눠서 최대 100개까지 담아 줘.
아래는 형식 예시야. 예시 자체는 내 경력에 넣지 마.
{"items":[{"category":"프로젝트","title":"팀 문서 검색 개선","organization":"","period":"","role":"백엔드 개발","content":"문서 검색을 구현했다.","result":""}]}`;

const categories = new Map(contextCategories.flatMap(([key,label]) => [[key,key],[label,key]]));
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
  const rows = readRows(block ? block[1] : text);
  if (!rows) return {items:[], skipped:0, error:'형식을 읽지 못했어요. AI 답을 그대로 붙여 넣어 주세요.'};

  const items = [];
  for (const row of rows) {
    const category = categories.get(typeof row?.category === 'string' && row.category.trim());
    if (!category || typeof row.title !== 'string' || !row.title.trim()) continue;
    const item = {clientId:'ctx-' + crypto.randomUUID(), category, truncated:false};
    let invalid = false;
    for (const [key,,max] of contextFields) {
      const value = typeof row[key] === 'string' ? row[key].trim() : '';
      if (value.includes('\0')) invalid = true;
      if (value.length > max) item.truncated = true;
      item[key] = value.slice(0,max).replace(/[\uD800-\uDBFF]$/u, '');
    }
    if (!invalid) items.push(item);
  }
  return {items, skipped:rows.length-items.length, error:''};
}

export function needsCheck(item) {
  return Boolean(item.period || /\d/.test((item.content ?? '') + (item.result ?? '')));
}

const normalizedTitle = title => title.replace(/\s+/g, '').toLowerCase();
export function isDuplicate(item, existing) {
  return existing.some(row => row.category === item.category && normalizedTitle(row.title) === normalizedTitle(item.title));
}

export function shouldShowContextIntro({items, isPending, isError}, preferences) {
  return !isPending && !isError && items?.length === 0 && !preferences.contextIntroClosed;
}
