package com.janovel.domain.chat.app;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class ProposalHistoryTests {

    private static final String BASE = "신입 교육을 기획했습니다. 매주 회의를 주도했습니다. 결과를 공유했습니다.";
    private static final String TWO_EDITS = "신입 교육을 준비했습니다. 매주 회의를 함께 진행했습니다. 결과를 공유했습니다.";

    @Test
    @DisplayName("다른 팀의 매출 뒤에 문장이 추가되어도 그 수치를 앞 팀의 수정안 반영으로 오인하지 않는다")
    void matchingSentenceAtEndIsNotUnique() {
        String base = "A팀의 연간 매출은 10% 이상 늘었습니다. B팀의 연간 매출은 20% 이상 늘었습니다.";
        String candidate = base.replace("10%", "20%");
        String current = base.replace("10%", "15%") + " 목표를 달성했습니다.";

        assertThat(ProposalHistory.describe(base, candidate, current, true)).contains("판단 보류");
    }

    @Test
    @DisplayName("수정안과 현재 본문이 같으면 모든 구절을 반영됨으로 한 번에 알린다")
    void currentEqualsCandidateMarksAllApplied() {
        String text = ProposalHistory.describe(BASE, TWO_EDITS, TWO_EDITS, true);
        assertThat(text).startsWith("수정 제안(현재 본문에 반영됨):")
                .contains("“기획했습니다.” → “준비했습니다.”").doesNotContain("[");
    }

    @Test
    @DisplayName("제안 당시 본문과 현재 본문이 같으면 직전 수정안을 미반영으로 알린다")
    void currentEqualsBaseMarksAllUnapplied() {
        String text = ProposalHistory.describe(BASE, TWO_EDITS, BASE, true);
        assertThat(text).startsWith("수정 제안(현재 본문에 미반영):").contains("“주도했습니다.”").doesNotContain("[");
    }

    @Test
    @DisplayName("직전이 아닌 수정안이 모두 미반영이면 첫 구절만 남긴 한 줄로 줄인다")
    void olderUnappliedIsCollapsed() {
        String text = ProposalHistory.describe(BASE, TWO_EDITS, BASE, false);
        assertThat(text).isEqualTo("이전 수정 제안 2곳(현재 본문에 미반영): “기획했습니다.” → “준비했습니다.”");
    }

    @Test
    @DisplayName("일부 구절만 반영했으면 구절마다 반영 여부를 붙인다")
    void mixedStatusesAreLabeledPerPhrase() {
        String current = "신입 교육을 준비했습니다. 매주 회의를 주도했습니다. 결과를 공유했습니다.";
        String text = ProposalHistory.describe(BASE, TWO_EDITS, current, false);
        assertThat(text).startsWith("수정 제안(현재 본문 기준):")
                .contains("- [반영됨] “기획했습니다.” → “준비했습니다.”")
                .contains("- [미반영] “주도했습니다.” → “함께 진행했습니다.”");
    }

    @Test
    @DisplayName("수정 후 문구가 본문 여러 곳에 있으면 반영됐다고 단정하지 않는다")
    void repeatedPhraseIsUndecided() {
        String base = "교육을 기획했습니다. 행사를 운영했습니다.";
        String candidate = "교육을 준비했습니다. 행사를 운영했습니다.";
        String current = "교육을 준비했습니다. 행사를 운영했습니다. 교육을 준비했습니다. 행사를 운영했습니다.";
        assertThat(ProposalHistory.describe(base, candidate, current, true))
                .startsWith("수정 제안(판단 보류):").doesNotContain("반영됨");
    }

    @Test
    @DisplayName("반영한 뒤 사용자가 그 구절을 다시 고쳤으면 판단을 보류한다")
    void rewrittenPhraseIsUndecided() {
        String base = "교육을 기획했습니다. 행사를 운영했습니다.";
        String candidate = "교육을 준비했습니다. 행사를 운영했습니다.";
        String current = "교육 과정을 새로 만들었습니다. 행사를 운영했습니다.";
        assertThat(ProposalHistory.describe(base, candidate, current, true)).startsWith("수정 제안(판단 보류):");
    }

    @Test
    @DisplayName("삭제만 한 구절은 앞뒤 문맥으로 반영 여부를 판별한다")
    void deletionUsesContext() {
        String base = "교육을 기획했습니다. 불필요한 해명입니다. 행사를 운영했습니다.";
        String candidate = "교육을 기획했습니다. 행사를 운영했습니다.";
        String edited = "앞에 한 줄을 더했습니다. 교육을 기획했습니다. 행사를 운영했습니다.";
        String kept = "앞에 한 줄을 더했습니다. 교육을 기획했습니다. 불필요한 해명입니다. 행사를 운영했습니다.";
        assertThat(ProposalHistory.describe(base, candidate, edited, true)).startsWith("수정 제안(현재 본문에 반영됨):");
        assertThat(ProposalHistory.describe(base, candidate, kept, true)).startsWith("수정 제안(현재 본문에 미반영):");
    }

    @Test
    @DisplayName("바뀐 부분이 너무 길면 비교하지 않고 상태 없이 보낸다")
    void longBodyFallsBackWithoutStatus() {
        String base = "처음 쓴 문장입니다 ".repeat(800);
        String candidate = "새로 쓴 표현입니다 ".repeat(800);
        String text = ProposalHistory.describe(base, candidate, base, true);
        assertThat(text).doesNotContain("현재 본문").doesNotContain("[").contains("새로 쓴 표현입니다");
    }

    @Test
    @DisplayName("고친 표현이 본문 여러 곳에 있으면 위치를 구분할 수 있게 앞 단어를 함께 보인다")
    void repeatedOriginalShowsLocation() {
        String base = "신입 교육을 기획했습니다.\n정기 워크숍을 기획했습니다.";
        String candidate = "신입 교육을 기획했습니다.\n정기 워크숍을 준비했습니다.";
        assertThat(ProposalHistory.describe(base, candidate, base, true))
                .contains("“워크숍을 기획했습니다.” → “워크숍을 준비했습니다.”");
    }

    @Test
    @DisplayName("붙어 있는 두 구절을 적용한 뒤 먼 문장만 고쳐도 반영됨으로 판별한다")
    void adjacentEditsStayAppliedAfterUnrelatedEdit() {
        String base = "저는 팀에서 회의를 주도했습니다. 결과를 공유했습니다. 마지막 문장입니다.";
        String candidate = "저는 팀 회의를 함께 이끌었습니다. 결과를 공유했습니다. 마지막 문장입니다.";
        String current = "저는 팀 회의를 함께 이끌었습니다. 결과를 공유했습니다. 마지막 문장을 고쳤습니다.";
        assertThat(ProposalHistory.describe(base, candidate, current, true))
                .startsWith("수정 제안(현재 본문에 반영됨):")
                .contains("“팀에서 회의를 주도했습니다.” → “팀 회의를 함께 이끌었습니다.”");
    }

    @Test
    @DisplayName("끝에 덧붙인 문장은 적용 후 다른 문장을 고쳐도 반영됨, 적용하지 않으면 미반영이다")
    void appendedSentenceUsesLongerContext() {
        String base = "교육을 기획했습니다. 결과를 공유했습니다.";
        String candidate = "교육을 기획했습니다. 결과를 공유했습니다. 앞으로도 성장하겠습니다.";
        String applied = "교육을 준비했습니다. 결과를 공유했습니다. 앞으로도 성장하겠습니다.";
        String skipped = "교육을 준비했습니다. 결과를 공유했습니다.";
        assertThat(ProposalHistory.describe(base, candidate, applied, true)).startsWith("수정 제안(현재 본문에 반영됨):");
        assertThat(ProposalHistory.describe(base, candidate, skipped, true)).startsWith("수정 제안(현재 본문에 미반영):");
    }

    @Test
    @DisplayName("공백이나 줄바꿈만 바뀐 구간은 같은 문구끼리의 변경으로 보내지 않는다")
    void whitespaceOnlyChangeIsNotListed() {
        String base = "A를 했습니다. B를 했습니다. C를 기획했습니다.";
        String candidate = "A를 했습니다.\n\nB를 했습니다. C를 준비했습니다.";
        String text = ProposalHistory.describe(base, candidate, base, true);
        assertThat(text).contains("“기획했습니다.” → “준비했습니다.”").doesNotContain("“A를 했습니다.” → “A를 했습니다.”")
                .doesNotContain("했습니다.” → “A를");
    }

    @Test
    @DisplayName("제안 당시 본문이 비어 있으면 수정안 전체를 그대로 보낸다")
    void emptyBaseReturnsCandidate() {
        assertThat(ProposalHistory.describe("", "새 글입니다.", "새 글입니다.", true)).isEqualTo("새 글입니다.");
        assertThat(ProposalHistory.describe(null, "새 글입니다.", "", true)).isEqualTo("새 글입니다.");
    }

    @Test
    @DisplayName("다른 팀에 이미 나온 수치는 넓은 문맥으로 위치를 구분해 판별한다")
    void otherTeamsAmountIsNotAnEdit() {
        String base = "A팀 매출은 100만 원을 넘었습니다. B팀 매출은 100만 원을 넘었습니다. C팀 매출은 200만 원을 넘었습니다.";
        String candidate = base.replace("A팀 매출은 100만", "A팀 매출은 200만");
        String more = " 실적을 정리했습니다.";
        assertThat(ProposalHistory.describe(base, candidate, base + more, true)).contains("현재 본문에 미반영");
        assertThat(ProposalHistory.describe(base, candidate, candidate + more, true)).contains("현재 본문에 반영됨");
    }

    @Test
    @DisplayName("대상 구절은 다시 썼고 다른 문장만 수정안과 같으면 판단을 보류한다")
    void unrelatedMatchAfterRewrite() {
        String base = "이전 직장에서는 백엔드 개발을 담당했습니다. 성과를 공유했습니다. 이번 프로젝트에서는 인프라 개발을 지원했습니다. 성과를 기록했습니다.";
        String candidate = base.replace("지원했습니다.", "담당했습니다.");
        String current = base.replace("지원했습니다.", "보조했습니다.");
        assertThat(ProposalHistory.describe(base, candidate, current, true)).contains("판단 보류");
    }

    @Test
    @DisplayName("수정 후 문구가 더 긴 숫자나 단어의 일부에 불과하면 판단을 보류한다")
    void partialWordIsNotAnEdit() {
        assertThat(ProposalHistory.describe("A팀 목표 10", "A팀 목표 20", "A팀 목표 200", true))
                .contains("판단 보류");
        assertThat(ProposalHistory.describe("지원했습니다.", "주도했습니다.", "공동주도했습니다.", true))
                .contains("판단 보류");
    }
}
