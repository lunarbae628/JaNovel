import test from 'node:test';
import assert from 'node:assert/strict';
import {averageCost, cost, errorRate, membersBy} from '../src/admin-report.js';

test('비용이 없는 날, 미산정 호출, 1센트 미만 비용을 구분하고 산정된 호출로만 평균을 낸다', () => {
  assert.equal(cost({calls:0}), '$0.00');
  assert.equal(cost({calls:2,unpriced:2,costMicrousd:null}), '미산정');
  assert.equal(cost({calls:1,costMicrousd:3}), '$0.000003');
  assert.equal(averageCost({calls:3,unpriced:1,costMicrousd:50000}), '$0.025');
  assert.equal(averageCost({calls:3,unpriced:3,costMicrousd:null}), '미산정');
});

test('오류율에 실패와 시간 초과를 합산하고 미완료는 별도로 센다', () => {
  assert.equal(errorRate({calls:8,failed:1,timeouts:1,incomplete:1}), '25%');
  assert.equal(errorRate({calls:0,failed:0,timeouts:0}), '—');
});

test('비용 순위에 미산정 회원을 넣지 않고 순위별 상위 10명만 고른다', () => {
  const rows=[{callRank:1,costRank:null},{callRank:11,costRank:1},{callRank:2,costRank:2}];
  assert.deepEqual(membersBy(rows,'costRank'),[rows[1],rows[2]]);
  assert.deepEqual(membersBy(rows,'callRank'),[rows[0],rows[2]]);
});
