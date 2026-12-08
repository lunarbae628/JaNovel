import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createServer} from 'vite';
import {fileURLToPath} from 'node:url';

test('빈 문항에서 경험을 불러오는 중이거나 조회에 실패해도 직접 쓰기를 제공한다', async () => {
  const vite = await createServer({
    root:fileURLToPath(new URL('..', import.meta.url)), configFile:false,
    server:{middlewareMode:true, hmr:false, watch:null}, appType:'custom',
  });
  try {
    const {default:DraftStarter} = await vite.ssrLoadModule('/src/components/ExperienceSelectionPreview.jsx');
    for (const contextQuery of [{isPending:true}, {isError:true, error:new Error()}]) {
      const html = renderToStaticMarkup(React.createElement(DraftStarter, {contextQuery, onWrite:() => {}}));
      assert.match(html, /<button[^>]*>직접 쓰기<\/button>/);
      assert.match(html, contextQuery.isError ? /다시 불러오기/ : /불러오는 중/);
    }
  } finally {
    await vite.close();
  }
});
