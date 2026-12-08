package com.janovel.global.devseed;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.application.app.ApplicationService;
import com.janovel.domain.application.dto.ApplicationDetail;
import com.janovel.domain.application.dto.ApplicationRegistration;
import com.janovel.domain.application.dto.ApplicationSummary;
import com.janovel.domain.auth.app.DevAccount;
import com.janovel.domain.interview.app.InterviewPreparations;
import com.janovel.domain.schedule.app.ScheduleItems;
import com.janovel.domain.schedule.dto.ScheduleItemView;
import com.janovel.domain.writing.app.WritingHistory;
import com.janovel.domain.writing.dto.WritingHistoryDetail;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.StreamSupport;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.DefaultApplicationArguments;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class DevSeedTests {

    @Test
    @DisplayName("예시 파일에 경험 32개와 개인 설정이 있고 분류별 칸을 사용한다")
    void sampleContainsExperiencesAndSettings() throws Exception {
        try (var input = new ClassPathResource("dev-seed/sample-workspace.json").getInputStream()) {
            var sample = JsonMapper.builder().build().readTree(input);
            var experiences = sample.path("experiences");
            assertThat(experiences.size()).isEqualTo(32);
            assertThat(experiences).allSatisfy(item -> {
                var category = item.path("category").stringValue();
                if (Set.of("project", "experience").contains(category)) {
                    assertThat(item.path("content").asString()).isEmpty();
                    assertThat(item.path("action").asString()).isNotBlank();
                } else {
                    assertThat(item.path("content").asString()).isNotBlank();
                    for (var field : List.of("situation", "task", "action", "result")) {
                        assertThat(item.path(field).asString()).isEmpty();
                    }
                }
            });
            assertThat(sample.path("settings").path("targetRole").asString()).isEqualTo("Java/Spring 백엔드");
            assertThat(sample.path("settings").path("writingStyle").asString()).isEqualTo("짧은 문장, 수치를 앞에");
        }
    }

    @Nested
    @DisplayName("local 프로필")
    @SpringBootTest
    @ActiveProfiles("local")
    @Import(TestcontainersConfiguration.class)
    @Transactional
    class LocalProfile {

        @Autowired
        private DevSeed devSeed;
        @Autowired
        private DevAccount devAccount;
        @Autowired
        private ApplicationService applications;
        @Autowired
        private WritingHistory writing;
        @Autowired
        private ScheduleItems schedule;
        @Autowired
        private InterviewPreparations interviews;
        @Autowired
        private JdbcClient jdbc;
        @Autowired
        private JsonMapper json;

        @Test
        @DisplayName("개발 계정에 경험 32개, 개인 설정 한 행과 예시 지원 건 4개, 각 문항 묶음·작성 이력·일정·면접 준비를 넣는다")
        void seedsSampleWorkspace() throws Exception {
            long userId = emptyDevAccount();
            var sample = json.readTree(new ClassPathResource("dev-seed/sample-workspace.json").getInputStream());

            devSeed.run(new DefaultApplicationArguments());

            assertThat(jdbc.sql("SELECT count(*) FROM experiences WHERE user_id = ?")
                    .param(userId).query(Integer.class).single()).isEqualTo(32);
            assertThat(jdbc.sql("SELECT target_role, writing_style, version FROM user_settings WHERE user_id = ?")
                    .param(userId).query().listOfRows())
                    .containsExactly(Map.of("target_role", "Java/Spring 백엔드",
                            "writing_style", "짧은 문장, 수치를 앞에", "version", 1L));
            var seeded = applications.findAllByUser(userId);
            assertThat(seeded).hasSize(4);
            assertThat(jdbc.sql("SELECT application_id FROM question_sets WHERE user_id = ? AND kind = 'application'")
                    .param(userId).query(Long.class).list())
                    .containsExactlyInAnyOrderElementsOf(seeded.stream().map(ApplicationSummary::id).toList());
            assertThat(seeded.stream().map(ApplicationSummary::company))
                    .containsExactly("모노랩", "솔빛테크", "브릭스", "루트페이");

            var monolabSample = sampleOf(sample, "모노랩");
            var monolab = detailOf(userId, seeded, "모노랩");
            assertThat(monolab.questions()).hasSize(monolabSample.get("questions").size());
            var writingSample = monolabSample.get("questions").get(0).get("writing");
            var history = writing.find(userId, monolab.questions().getFirst().id());
            assertThat(history.versions().stream().map(WritingHistoryDetail.Version::name))
                    .containsExactlyElementsOf(names(writingSample.get("versions")));
            assertThat(history.versions().stream().mapToInt(version -> version.snapshots().size()).sum())
                    .isEqualTo(snapshotSteps(writingSample.get("versions")));
            assertThat(history.versions().stream().filter(version -> version.id() == history.activeVersionId())
                    .findFirst().orElseThrow().name()).isEqualTo(writingSample.get("open").stringValue());

            var solbit = detailOf(userId, seeded, "솔빛테크");
            assertThat(interviews.get(userId, solbit.id()).questions())
                    .hasSize(sampleOf(sample, "솔빛테크").get("interview").get("questions").size());
            var expectedStatuses = Map.of("모노랩", "서류 제출", "솔빛테크", "서류 합격",
                    "브릭스", "서류 합격", "루트페이", "관심");
            for (var application : seeded) {
                assertThat(jdbc.sql("SELECT name FROM application_statuses WHERE id = ?")
                        .param(application.statusId()).query(String.class).single())
                        .isEqualTo(expectedStatuses.get(application.company()));
            }

            Set<Long> seededIds = seeded.stream().map(ApplicationSummary::id).collect(Collectors.toSet());
            assertThat(schedule.list(userId).stream().map(ScheduleItemView::applicationId).filter(seededIds::contains))
                    .hasSize(2);
        }

        @Test
        @DisplayName("예시에 쓰는 상태 이름을 찾지 못하면 예시를 남기지 않고 실행을 중단한다")
        void stopsWhenSampleStatusNameIsMissing() {
            long userId = emptyDevAccount();
            jdbc.sql("UPDATE application_statuses SET name = '서류 통과' WHERE user_id = ? AND name = '서류 합격'")
                    .param(userId).update();

            assertThatThrownBy(() -> devSeed.run(new DefaultApplicationArguments()))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("서류 합격");

            assertThat(applications.findAllByUser(userId)).isEmpty();
        }

        @Test
        @DisplayName("두 번 실행해도 한 번만 넣는다")
        void seedsOnlyOnce() throws Exception {
            long userId = emptyDevAccount();

            devSeed.run(new DefaultApplicationArguments());
            devSeed.run(new DefaultApplicationArguments());

            assertThat(applications.findAllByUser(userId)).hasSize(4);
        }

        @Test
        @DisplayName("개발 계정에 지원 건이 이미 있으면 넣지 않는다")
        void skipsWhenDevAccountHasApplications() throws Exception {
            long userId = emptyDevAccount();
            applications.register(userId, new ApplicationRegistration("내 회사", "백엔드", null, null, null,
                    List.of(), List.of(), List.of()));

            devSeed.run(new DefaultApplicationArguments());

            assertThat(applications.findAllByUser(userId)).extracting(ApplicationSummary::company)
                    .containsExactly("내 회사");
        }

        @Test
        @DisplayName("지원 건을 모두 지워도 기존 개인 설정과 경험을 보존한다")
        void preservesExistingSettingsAndExperiences() {
            long userId = emptyDevAccount();
            jdbc.sql("INSERT INTO user_settings (user_id, target_role) VALUES (?, ?)").params(userId, "데이터 엔지니어").update();
            jdbc.sql("INSERT INTO experiences (user_id, client_id, category, title) VALUES (?, 'mine', 'skill', '내 기술')")
                    .param(userId).update();

            devSeed.run(new DefaultApplicationArguments());

            assertThat(jdbc.sql("SELECT target_role FROM user_settings WHERE user_id = ?")
                    .param(userId).query(String.class).single()).isEqualTo("데이터 엔지니어");
            assertThat(jdbc.sql("SELECT client_id FROM experiences WHERE user_id = ?")
                    .param(userId).query(String.class).list()).containsExactly("mine");
        }

        /** 서버를 띄울 때 이미 넣은 예시를 이 테스트 트랜잭션 안에서 지워 빈 개발 계정에서 시작한다. */
        private long emptyDevAccount() {
            long userId = devAccount.findOrCreate();
            jdbc.sql("DELETE FROM applications WHERE user_id = :userId").param("userId", userId).update();
            jdbc.sql("DELETE FROM experiences WHERE user_id = ?").param(userId).update();
            jdbc.sql("DELETE FROM user_settings WHERE user_id = ?").param(userId).update();
            return userId;
        }

        private ApplicationDetail detailOf(long userId, List<ApplicationSummary> seeded, String company) {
            return applications.find(userId, seeded.stream().filter(item -> item.company().equals(company))
                    .findFirst().orElseThrow().id());
        }

        private static JsonNode sampleOf(JsonNode sample, String company) {
            return StreamSupport.stream(sample.get("applications").spliterator(), false)
                    .filter(item -> item.get("company").stringValue().equals(company)).findFirst().orElseThrow();
        }

        private static List<String> names(JsonNode versions) {
            return StreamSupport.stream(versions.spliterator(), false).map(version -> version.get("name").stringValue())
                    .toList();
        }

        private static int snapshotSteps(JsonNode versions) {
            return (int) StreamSupport.stream(versions.spliterator(), false)
                    .flatMap(version -> StreamSupport.stream(version.get("steps").spliterator(), false))
                    .filter(step -> step.has("snapshot")).count();
        }
    }

    @Nested
    @DisplayName("기본 프로필")
    @SpringBootTest
    @Import(TestcontainersConfiguration.class)
    class DefaultProfile {

        @Autowired
        private ApplicationContext context;

        @Test
        @DisplayName("local 프로필이 아니면 예시 데이터 초기화가 없다")
        void hasNoDevSeed() {
            assertThat(context.getBeanNamesForType(DevSeed.class)).isEmpty();
            assertThat(context.getBeanNamesForType(DevAccount.class)).isEmpty();
        }
    }
}
