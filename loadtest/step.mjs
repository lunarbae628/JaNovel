// 유지 구간에 시작한 요청만 단계별 통계에 넣는다.
export function stepTag(elapsed, targets, ramp, hold) {
  const length = ramp + hold;
  const index = Math.floor(elapsed / length);
  if (index >= targets.length) return 'down';
  const target = targets[index];
  return elapsed % length < ramp ? 'ramp' + target : String(target);
}
