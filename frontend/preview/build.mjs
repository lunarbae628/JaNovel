import {build} from 'vite';
import {readFileSync} from 'node:fs';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';

const here = new URL('./',import.meta.url);
const folder = new URL('../../_workspace/',here);
const bundle = await build({
  root:fileURLToPath(here), configFile:false, publicDir:false,
  // 라이브러리 빌드가 SVG를 인라인으로 바꿀 때 빠뜨리는 #plane, #trail 등의 조각 주소를 보존한다.
  plugins:[{
    name:'inline-svg-fragments', enforce:'pre',
    transform(css,id) {
      if (!id.endsWith('.css') || !css.includes('.svg#')) return;
      return css.replace(/url\((\.\.?\/[^()]+?\.svg)(#[\w-]+)\)/g,(_,file,fragment)=>{
        const data=readFileSync(new URL(file,pathToFileURL(id)),'base64');
        return `url("data:image/svg+xml;base64,${data}${fragment}")`;
      });
    },
  }],
  resolve:{alias:[
    {find:/^\.{1,2}\/auth\.js$/,replacement:fileURLToPath(new URL('posting-api.js',here))},
    {find:'pdfjs-dist/build/pdf.worker.min.mjs?url',replacement:fileURLToPath(new URL('pdf-worker.js',here))},
  ]},
  define:{'process.env.NODE_ENV':'"production"'},
  build:{write:false, cssCodeSplit:false, lib:{entry:fileURLToPath(new URL('App.jsx',here)), formats:['iife'], name:'JaNovelPreview'}},
});
const output = bundle.flatMap(part => part.output);
const code = output.find(file => file.type === 'chunk').code.replace(/<\/script/gi,'<\\/script');
const css = output.find(file => file.fileName.endsWith('.css')).source;
const license = await readFile(new URL('../public/licenses/lobe-icons.txt',here),'utf8');
const threeLicense = await readFile(new URL('../public/licenses/three.txt',here),'utf8');
const fontLicense = await readFile(new URL('../public/licenses/pretendard.txt',here),'utf8');
await mkdir(folder,{recursive:true});
const html = [
  '<!doctype html><html lang="ko"><head><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width,initial-scale=1">',
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; img-src data: blob:; font-src data:; media-src blob:; form-action \'none\'">',
  '<title>JaNovel · 오프라인 미리보기</title><style>',css,'</style></head>',
  '<body><div id="root"></div><script>',code,'</script>',
  '<!-- Provider icons from @lobehub/icons-static-svg 1.107.0',license,fontLicense,threeLicense,'--></body></html>',
].join('\n');
await writeFile(new URL('JaNovel.html',folder),html);
await writeFile(new URL('JaNovel-posting.html',folder),html.replace('<body>', '<body data-posting>'));
await writeFile(new URL('JaNovel-interview.html',folder),html.replace('<body>', '<body data-interview>'));
console.log('미리보기',fileURLToPath(new URL('JaNovel.html',folder)));
