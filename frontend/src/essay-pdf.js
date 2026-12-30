// A4에서 상하 70px, 좌우 72px 여백을 뺀 인쇄 영역. 미리보기는 같은 문서를 축소한다.
const width = 648;
const pageHeight = 980;
const lineHeight = 24;
const sectionGap = 28;
const headingGap = 9;
const titleHeight = 30;
const titleGap = 26;
const family = 'Pretendard, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
const bodyFont = '400 11pt ' + family;
const headingFont = '650 16px ' + family;
const titleFont = '700 21px ' + family;
const words = new Intl.Segmenter('ko', {granularity: 'grapheme'});

export const essayPageStyle = {
  font: bodyFont,
  '--essay-heading': headingFont,
  '--essay-title': titleFont,
  '--essay-line': lineHeight + 'px',
  '--essay-section-gap': sectionGap + 'px',
  '--essay-heading-gap': headingGap + 'px',
  '--essay-title-height': titleHeight + 'px',
  '--essay-title-gap': titleGap + 'px',
};

function wrap(text, measure) {
  return text.replace(/\r\n?/g, '\n').split('\n').flatMap(paragraph => {
    const lines = [];
    let line = '';
    for (const {segment} of words.segment(paragraph)) {
      if (line && measure(line + segment) > width) {
        const space = line.lastIndexOf(' ') + 1;
        const split = space > line.length / 2 ? space : line.length;
        lines.push(line.slice(0, split));
        line = line.slice(split);
      }
      line += segment;
    }
    return [...lines, line];
  });
}

export function paginateEssay(sections, measure, titleLines = 1) {
  const pages = [{first: true, sections: []}];
  let left = pageHeight - titleHeight * titleLines - titleGap;
  function nextPage() {
    pages.push({first: false, sections: []});
    left = pageHeight;
  }
  for (const section of sections) {
    const heading = wrap('Q' + section.number + '. ' + section.prompt, value => measure(value, true));
    const lines = wrap(section.text, measure);
    const minimum = headingGap + Math.min(3, lines.length) * lineHeight;
    if (heading.length * lineHeight + minimum > left && pages.at(-1).sections.length) nextPage();
    // 긴 문항은 마지막 두 줄과 답변 첫 부분을 같은 쪽에 둔다.
    while (heading.length * lineHeight + minimum > left) {
      const count = Math.min(heading.length - 2, Math.floor((left - headingGap) / lineHeight));
      if (count > 0) pages.at(-1).sections.push({...section, heading: heading.splice(0, count), lines: []});
      nextPage();
    }
    let offset = 0;
    while (offset < lines.length) {
      const header = offset ? [] : heading;
      const headingHeight = header.length ? header.length * lineHeight + headingGap : 0;
      const remaining = lines.length - offset;
      let count = Math.floor((left - headingHeight) / lineHeight);
      if (count < remaining) {
        // 쪽 끝에 가까운 문단 경계를 우선하고 마지막 한 줄만 다음 쪽으로 넘기지 않는다.
        const end = offset + count;
        const boundary = lines.lastIndexOf('', end - 1) + 1;
        if (boundary >= end - 3 && boundary > offset + 2) count = boundary - offset;
        if (remaining - count === 1 && count > 1) count--;
      }
      const visible = lines.slice(offset, offset + count);
      pages.at(-1).sections.push({...section, heading: header, lines: visible});
      left -= headingHeight + visible.length * lineHeight + sectionGap;
      offset += visible.length;
      if (offset < lines.length) nextPage();
    }
  }
  return pages;
}

export function essayLayout(title, sections) {
  const context = document.createElement('canvas').getContext('2d');
  if (!context) throw Error('layout');
  context.font = titleFont;
  const titleLines = wrap(title, value => context.measureText(value).width);
  const measure = (value, bold = false) => {
    context.font = bold ? headingFont : bodyFont;
    return context.measureText(value).width;
  };
  return {titleLines, pages: paginateEssay(sections, measure, titleLines.length)};
}
