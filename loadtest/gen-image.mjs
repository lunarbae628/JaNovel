// 이미지 공고 가져오기에 보낼 PNG를 만든다. 가짜 모델이 읽으므로 내용은 의미가 없고 크기와 형식만 실제 캡처와 비슷하게 맞춘다.
// 사용법: node gen-image.mjs <출력 경로> [너비=1000] [높이=2400]
import {writeFileSync} from 'node:fs';
import {deflateSync} from 'node:zlib';

const [out, width = 1000, height = 2400] = [process.argv[2], ...process.argv.slice(3).map(Number)];
if (!out) throw new Error('출력 경로가 필요합니다.');

const table = Array.from({length: 256}, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = bytes => {
  let c = 0xffffffff;
  for (const b of bytes) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, sum]);
};

// 흰 바탕에 글줄처럼 보이는 회색 띠를 그린다. 띠마다 길이와 점 무늬를 달리해 압축률을 실제 캡처와 비슷하게 둔다.
let seed = 7;
const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const lineLength = Array.from({length: Math.ceil(height / 28)}, () => 0.3 + random() * 0.65);
const raw = Buffer.alloc((width * 3 + 1) * height);
for (let y = 0; y < height; y++) {
  const row = y * (width * 3 + 1);
  const inText = y % 28 >= 6 && y % 28 < 22;
  const end = 60 + lineLength[Math.floor(y / 28)] * (width - 120);
  for (let x = 0; x < width; x++) {
    const ink = inText && x >= 60 && x < end && random() < 0.45;
    const value = ink ? 40 + Math.floor(random() * 60) : 255;
    raw.fill(value, row + 1 + x * 3, row + 4 + x * 3);
  }
}

const header = Buffer.alloc(13);
header.writeUInt32BE(width, 0);
header.writeUInt32BE(height, 4);
header[8] = 8; // 8비트
header[9] = 2; // RGB
writeFileSync(out, Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', header),
  chunk('IDAT', deflateSync(raw)),
  chunk('IEND', Buffer.alloc(0)),
]));
