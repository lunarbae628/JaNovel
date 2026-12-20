package com.janovel.domain.insight.app;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.application.exception.ApplicationErrorCode;
import com.janovel.domain.insight.exception.InsightErrorCode;
import com.janovel.global.exception.CustomException;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.annotation.Transactional;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@Transactional
class MyInsightsTests {

    @Autowired
    private MyInsights insights;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private TestUsers users;

    private long application(long user) {
        return InsightWorkerTests.application(jdbc, user);
    }

    private void rejects(long user, long app, String markdown, InsightErrorCode code) {
        assertThat(assertThrows(CustomException.class, () -> insights.save(user, app, markdown)).getErrorCode())
                .isEqualTo(code);
    }

    @Test
    @DisplayName("저장하면 마크다운 원문을 그대로 보관하고 같은 지원 건에 다시 저장하면 덮어쓴다")
    void saveOverwrites() {
        long user = users.create();
        long app = application(user);

        insights.save(user, app, "# 첫 분석\n\n<b>원문</b>");
        var updated = insights.save(user, app, "두 번째");

        var mine = insights.find(user, app).orElseThrow();
        assertThat(mine.markdown()).isEqualTo("두 번째");
        assertThat(mine.updatedAt()).isEqualTo(updated);
        assertThat(jdbc.sql("SELECT count(*) FROM user_posting_insights WHERE application_id = :id").param("id", app)
                .query(Integer.class).single()).isEqualTo(1);
    }

    @Test
    @DisplayName("공백뿐인 내용, 30,000자를 넘는 내용, NUL 문자는 거절하고 기존 인사이트를 지우지 않는다")
    void rejectsInvalidMarkdownAndKeepsPrevious() {
        long user = users.create();
        long app = application(user);
        insights.save(user, app, "이전 분석");

        rejects(user, app, " \n\t　 ", InsightErrorCode.INSIGHT_MARKDOWN_BLANK);
        rejects(user, app, "", InsightErrorCode.INSIGHT_MARKDOWN_BLANK);
        rejects(user, app, null, InsightErrorCode.INSIGHT_MARKDOWN_BLANK);
        rejects(user, app, "가".repeat(30_001), InsightErrorCode.INSIGHT_MARKDOWN_TOO_LONG);
        rejects(user, app, "본문\u0000", InsightErrorCode.INSIGHT_MARKDOWN_INVALID);

        assertThat(insights.find(user, app).orElseThrow().markdown()).isEqualTo("이전 분석");
    }

    @Test
    @DisplayName("정확히 30,000자까지는 저장하고 공백을 뺀 길이가 1자면 저장한다")
    void acceptsBoundaries() {
        long user = users.create();
        long app = application(user);

        insights.save(user, app, "가".repeat(30_000));
        assertThat(insights.find(user, app).orElseThrow().markdown()).hasSize(30_000);
        insights.save(user, app, "  a  ");
        assertThat(insights.find(user, app).orElseThrow().markdown()).isEqualTo("  a  ");
    }

    @Test
    @DisplayName("다른 사용자의 지원 건에는 저장도 삭제도 못 하고 조회해도 보이지 않는다")
    void otherUsersApplicationIsNotFound() {
        long owner = users.create();
        long other = users.create();
        long app = application(owner);
        insights.save(owner, app, "내 분석");

        assertThat(assertThrows(CustomException.class, () -> insights.save(other, app, "덮어쓰기")).getErrorCode())
                .isEqualTo(ApplicationErrorCode.APPLICATION_NOT_FOUND);
        assertThat(assertThrows(CustomException.class, () -> insights.delete(other, app, 1)).getErrorCode())
                .isEqualTo(ApplicationErrorCode.APPLICATION_NOT_FOUND);
        assertThat(insights.find(other, app)).isEmpty();
        assertThat(insights.find(owner, app).orElseThrow().markdown()).isEqualTo("내 분석");
    }
}
