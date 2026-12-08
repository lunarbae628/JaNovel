package com.janovel.domain.chat.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.chat.client.ChatModel;
import com.janovel.domain.chat.client.ChatPrompt;
import com.janovel.domain.chat.client.ModelReply;
import com.janovel.domain.chat.dto.ExperienceCandidate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestUsers.class})
class ChatMaterialsTests {

    @Autowired MockMvc mvc;
    @Autowired JdbcClient jdbc;
    @Autowired JsonMapper json;
    @Autowired TestUsers users;
    @MockitoBean ChatModel model;

    private final List<ChatPrompt> prompts = new ArrayList<>();
    private long user;
    private long question;
    private String token;

    @BeforeEach
    void createQuestion() throws Exception {
        user = users.create();
        token = users.bearerFor(user);
        var response = mvc.perform(post("/api/applications").header(AUTHORIZATION, token)
                        .contentType(MediaType.APPLICATION_JSON).content("""
                        {"company":"샘플 기업","role":"백엔드","questions":[{"prompt":"지원 동기","limit":700}]}
                        """)).andExpect(status().isCreated()).andReturn();
        question = json.readTree(response.getResponse().getContentAsString()).at("/questions/0/id").asLong();
        when(model.responder()).thenReturn("janovel");
        when(model.reply(any())).thenAnswer(call -> {
            prompts.add(call.getArgument(0));
            return new ModelReply("답변", "수정안", List.of());
        });
    }

    private ResultActions send(long questionId, String id, String kind, List<String> ids) throws Exception {
        return mvc.perform(post("/api/questions/{id}/chat", questionId).header(AUTHORIZATION, token)
                .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(Map.of(
                        "clientId", id, "kind", kind, "text", "도와줘", "experienceIds", ids, "baseText", "현재 본문"))));
    }

    @Test
    @DisplayName("후속 요청의 대화 이력에 직전 답변의 후보 번호와 내용을 순서대로 담는다")
    void remembersNumberedCandidates() throws Exception {
        var cards = List.of(
                new ExperienceCandidate("", "skill", "첫 번째", "", "", "", "", "", "", "기술 설명"),
                new ExperienceCandidate("", "project", "두 번째", "", "5월", "", "", "", "검색 개선", ""));
        when(model.reply(any())).thenAnswer(call -> {
            prompts.add(call.getArgument(0));
            return new ModelReply("정리했어요", "", cards);
        });
        send(question, "first", "chat", List.of()).andExpect(status().isOk());
        send(question, "follow-up", "chat", List.of()).andExpect(status().isOk());
        var answer = prompts.getLast().history().getLast();
        assertThat(answer.role()).isEqualTo("assistant");
        assertThat(answer.text()).contains("정리했어요", "기술 설명", "5월", "검색 개선")
                .containsPattern("(?s)첫 번째.*두 번째");
        assertThat(answer.text()).containsPattern("\"key\"\\s*:\\s*\"1\"")
                .containsPattern("\"key\"\\s*:\\s*\"2\"");
    }

    @Test
    @Transactional
    @DisplayName("문항을 읽었지만 공고 자료가 사라졌으면 모델 호출 전에 404를 반환한다")
    void rejectsMissingPostingBeforeModelCall() throws Exception {
        // 문항과 공고를 차례로 읽는 중 삭제된 경우와 같은 조회 결과를 만든다.
        jdbc.sql("SET CONSTRAINTS ALL DEFERRED").update();
        jdbc.sql("UPDATE question_sets SET application_id = -1 WHERE user_id = ? AND kind = 'application'")
                .param(user).update();

        send(question, "deleted-posting", "chat", List.of()).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error").value("CHAT_NOT_FOUND"));
        verifyNoInteractions(model);
    }

    @Test
    @DisplayName("초안에는 고른 경험과 개인 설정만 보내고 후속 대화는 최근 초안의 경험과 최근 여덟 메시지를 쓴다")
    void buildsPromptFromOwnedMaterials() throws Exception {
        jdbc.sql("""
                INSERT INTO experiences (user_id, client_id, category, title, situation, task, action, result)
                SELECT ?, 'ex-' || n, 'project', '경험제목' || n, '상황' || n, '역할' || n, '행동' || n, '결과' || n
                FROM generate_series(1,3) n
                """).param(user).update();
        jdbc.sql("INSERT INTO user_settings (user_id,target_role,writing_style) VALUES (?, '서버 개발', '짧은 문장')")
                .param(user).update();
        send(question, "draft", "draft", List.of("ex-2", "ex-1")).andExpect(status().isOk())
                .andExpect(jsonPath("$.assistant.usedExperiences[0].id").value("ex-2"))
                .andExpect(jsonPath("$.assistant.usedExperiences[1].title").value("경험제목1"));
        assertThat(prompts.getFirst().materials()).contains("샘플 기업", "백엔드", "지원 동기", "700", "현재 본문",
                "상황2", "역할2", "행동2", "결과2", "경험제목1", "서버 개발", "짧은 문장").doesNotContain("경험제목3");
        jdbc.sql("""
                INSERT INTO chat_messages (user_id,question_id,client_id,role,kind,text)
                SELECT ?, ?, 'history-' || n, 'user', 'chat', '이전' || n FROM generate_series(1,10) n ORDER BY n
                """).params(user, question).update();
        send(question, "next", "chat", List.of()).andExpect(status().isOk());
        assertThat(prompts.getLast().materials()).contains("행동2", "행동1").doesNotContain("경험제목3");
        assertThat(prompts.getLast().history()).hasSize(8);
        assertThat(prompts.getLast().history().getFirst().text()).isEqualTo("이전3");
        assertThat(prompts.getLast().history().getLast().text()).isEqualTo("이전10");
    }

    @Test
    @DisplayName("남의 경험과 글자 수 합계 초과를 모델 호출 전에 거절하고 짧은 경험 25개는 허용한다")
    void checksSelectedExperiencesBeforeModel() throws Exception {
        var ids = IntStream.rangeClosed(1,25).mapToObj(i -> "s" + i).toList();
        jdbc.sql("""
                INSERT INTO experiences (user_id,client_id,category,title,content)
                SELECT ?, 's' || n, 'skill', '기술', repeat('가',4000) FROM generate_series(1,25) n
                """).param(user).update();
        jdbc.sql("INSERT INTO experiences (user_id,client_id,category,title) VALUES (?, 'foreign', 'skill', '비공개')")
                .param(users.create()).update();
        send(question, "foreign", "draft", List.of("foreign")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        send(question, "long", "draft", ids).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("CHAT_EXPERIENCE_TOO_LONG"));
        verifyNoInteractions(model);
        jdbc.sql("UPDATE experiences SET content = '짧게' WHERE user_id = ?").param(user).update();
        send(question, "short", "draft", ids).andExpect(status().isOk())
                .andExpect(jsonPath("$.assistant.usedExperiences.length()").value(25));
    }

    @Test
    @DisplayName("공통 자소서는 공고 자료를 생략하고 정리 대화에는 저장한 경험의 제목만 붙인다")
    void limitsMaterialsByThread() throws Exception {
        long set = jdbc.sql("INSERT INTO question_sets (user_id,kind) VALUES (?,'template') RETURNING id")
                .param(user).query(Long.class).single();
        long template = jdbc.sql("INSERT INTO essay_questions (set_id,prompt,position) VALUES (?,'공통 질문',1) RETURNING id")
                .param(set).query(Long.class).single();
        send(template, "template", "chat", List.of()).andExpect(status().isOk());
        assertThat(prompts.getLast().materials()).contains("공통 질문").doesNotContain("샘플 기업", "posting");
        jdbc.sql("INSERT INTO experiences (user_id,client_id,category,title,action) VALUES (?, 'x', 'project', '저장 제목', '비공개 행동')")
                .param(user).update();
        mvc.perform(post("/api/experience-chat").header(AUTHORIZATION, token).contentType(MediaType.APPLICATION_JSON)
                .content("{\"clientId\":\"organize\",\"text\":\"경험 정리\"}")).andExpect(status().isOk())
                .andExpect(jsonPath("$.assistant.candidate").value(""));
        assertThat(prompts.getLast().materials()).contains("저장 제목", "project").doesNotContain("비공개 행동", "샘플 기업");
    }
}
