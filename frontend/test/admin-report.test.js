import test from 'node:test';
import assert from 'node:assert/strict';
import {averageCost, cost, errorRate, membersBy, remainingQuota} from '../src/admin-report.js';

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

test('지금 쓸 수 있는 횟수는 기능별 한도와 일·월 전체 잔여량 중 가장 작은 값이다', () => {
  const data={
    usage:{daily:8,dailyDrafts:2,dailyChats:6,dailyExperiences:0,monthly:18,monthlyDrafts:4},
    effective:{daily:12,dailyDrafts:7,dailyChats:5,dailyExperiences:null,monthly:21,monthlyDrafts:5},
  };
  assert.equal(remainingQuota(data,'dailyDrafts'),1);
  assert.equal(remainingQuota(data,'dailyChats'),0);
  assert.equal(remainingQuota(data,'dailyExperiences'),3);
  assert.equal(remainingQuota(data,'daily'),3);
  data.effective.monthly=null;
  assert.equal(remainingQuota(data,'dailyExperiences'),4);
  data.effective.daily=null;
  assert.equal(remainingQuota(data,'dailyExperiences'),null);
});

test('오늘 전체는 세 기능의 남은 횟수를 합치고 공통 일·월 한도를 한 번만 적용한다', () => {
  const data={
    usage:{daily:0,dailyDrafts:0,dailyChats:0,dailyExperiences:0,monthly:0,monthlyDrafts:0},
    effective:{daily:null,dailyDrafts:3,dailyChats:10,dailyExperiences:10,monthly:null,monthlyDrafts:null},
  };
  assert.equal(remainingQuota(data,'daily'),23);
  data.usage={daily:23,dailyDrafts:3,dailyChats:10,dailyExperiences:10,monthly:23,monthlyDrafts:3};
  assert.equal(remainingQuota(data,'daily'),0);
  data.effective.dailyDrafts=null;
  data.effective.monthlyDrafts=5;
  assert.equal(remainingQuota(data,'daily'),2);
  data.effective.dailyChats=null;
  assert.equal(remainingQuota(data,'daily'),null);
  data.effective.daily=30;
  assert.equal(remainingQuota(data,'daily'),7);
  data.effective.monthly=26;
  assert.equal(remainingQuota(data,'daily'),3);
  data.effective.monthly=20;
  assert.equal(remainingQuota(data,'daily'),0);
});
