package com.janovel.domain.application.api;

import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.http.HttpHeaders.AUTHORIZATION;
import static org.springframework.http.HttpHeaders.LOCATION;
import static org.springframework.http.HttpHeaders.RETRY_AFTER;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import com.janovel.domain.application.client.PostingModelClient;
import com.janovel.domain.application.client.PostingPageClient;
import com.janovel.domain.application.dto.ImportedPosting;
import com.jayway.jsonpath.JsonPath;
import java.util.List;
import org.jsoup.Jsoup;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.ResultMatcher;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@AutoConfigureMockMvc
class PostingImportRateLimitTests {

    private static final String URL = "https://careers.example.com/jobs/rate-limit";
    private static final ImportedPosting POSTING = new ImportedPosting("예시 회사", "백엔드", "", "", "",
            List.of(), List.of(), List.of(), List.of(), "");

    @Autowired
    private MockMvc mvc;

    @Autowired
    private TestUsers users;

    @MockitoBean
    private PostingPageClient page;

    @MockitoBean
    private PostingModelClient model;

    @Test
    @DisplayName("공고의 마감란에 수시채용이 명시되면 가져오기 응답에 날짜 없이 수시채용을 반환한다")
    void importsRollingDeadline() throws Exception {
        when(page.fetch(URL)).thenReturn(Jsoup.parse("""
                <main><h2>주요 업무</h2><p>API를 개발합니다.</p><p>마감일: 수시채용</p></main>
                """, URL));
        when(model.classifyText(anyLong(), any(), anyLong())).thenReturn(POSTING);
        importLink(users.bearer()).andExpect(status().isOk())
                .andExpect(jsonPath("$.deadlineKind").value("rolling"))
                .andExpect(jsonPath("$.deadline").value(""))
                .andExpect(jsonPath("$.deadlineTime").value(""));
    }

    @Test
    @DisplayName("링크 요청은 같은 사용자의 새 토큰으로도 11번째부터 모델 호출 전에 거절한다")
    void limitsLinkImportsByUser() throws Exception {
        long userId = users.create();
        String authorization = users.bearerFor(userId);
        when(page.fetch(URL)).thenReturn(Jsoup.parse("<main><h2>주요 업무</h2><p>API를 개발합니다.</p></main>", URL));
        when(model.classifyText(anyLong(), any(), anyLong())).thenReturn(POSTING);

        for (int attempt = 0; attempt < 10; attempt++) {
            importLink(authorization).andExpect(status().isOk()).andExpect(jsonPath("$.company").value("예시 회사"));
        }

        importLink(users.bearerFor(userId)).andExpect(rateLimited());
        verify(model, times(10)).classifyText(anyLong(), any(), anyLong());
        importLink(users.bearer()).andExpect(status().isOk());
        when(model.classifyImage(anyLong(), any(), eq("image/png"), anyLong())).thenReturn(POSTING);
        importImageAndWait(authorization);
    }

    @Test
    @DisplayName("공고 이미지 결과는 다른 슬롯에서도 소유자만 조회하고, 만료되면 소유자도 볼 수 없다")
    void protectsImageResult(@Autowired org.springframework.jdbc.core.simple.JdbcClient jdbc) throws Exception {
        when(model.classifyImage(anyLong(), any(), eq("image/png"), anyLong())).thenReturn(POSTING);
        String owner = users.bearer();
        String location = importImageAndWait(owner);
        mvc.perform(get(location).header(AUTHORIZATION, users.bearer())).andExpect(status().isNotFound());
        var id = java.util.UUID.fromString(location.substring(location.lastIndexOf('/') + 1));
        assertTrue(jdbc.sql("SELECT EXISTS (SELECT 1 FROM posting_import_jobs WHERE id=? AND result IS NOT NULL)")
                .param(id).query(Boolean.class).single());
        jdbc.sql("UPDATE posting_import_jobs SET expires_at=now() WHERE id=?").param(id).update();
        mvc.perform(get(location).header(AUTHORIZATION, owner)).andExpect(status().isNotFound());
    }

    @Test
    @DisplayName("이미지 요청은 11번째부터 거절하고 작업 상태 조회와 다른 사용자의 요청은 허용한다")
    void limitsImageImportsWithoutCountingPolls() throws Exception {
        String authorization = users.bearer();
        when(model.classifyImage(anyLong(), any(), eq("image/png"), anyLong())).thenReturn(POSTING);
        String location = importImageAndWait(authorization);

        for (int attempt = 0; attempt < 12; attempt++) {
            mvc.perform(get(location).header(AUTHORIZATION, authorization)).andExpect(status().isOk());
        }
        for (int attempt = 0; attempt < 9; attempt++) {
            importImageAndWait(authorization);
        }

        importImage(authorization).andExpect(rateLimited());
        verify(model, times(10)).requireConfigured();
        verify(model, times(10)).classifyImage(anyLong(), any(), eq("image/png"), anyLong());
        mvc.perform(get(location).header(AUTHORIZATION, authorization)).andExpect(status().isOk());
        importImageAndWait(users.bearer());
    }

    @Test
    @DisplayName("로그인하지 않으면 두 가져오기 경로 모두 요청 제한 확인 전에 401을 반환한다")
    void authenticatesBeforeLimiting() throws Exception {
        mvc.perform(post("/api/postings/import")).andExpect(status().isUnauthorized());
        mvc.perform(multipart("/api/postings/import-image")).andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("OpenAPI의 두 가져오기 응답에 429와 Retry-After가 표시된다")
    void documentsRateLimitForBothImports() throws Exception {
        mvc.perform(get("/swagger-ui.html")).andExpect(status().is3xxRedirection());
        mvc.perform(get("/swagger-ui/index.html")).andExpect(status().isOk());
        mvc.perform(get("/v3/api-docs")).andExpect(status().isOk())
                .andExpect(jsonPath("$.paths['/api/postings/import'].post.responses['429'].headers['Retry-After']").exists())
                .andExpect(jsonPath("$.paths['/api/postings/import-image'].post.responses['429'].headers['Retry-After']").exists());
    }

    private ResultActions importLink(String authorization) throws Exception {
        return mvc.perform(post("/api/postings/import").header(AUTHORIZATION, authorization)
                .contentType(MediaType.APPLICATION_JSON).content("{\"url\":\"" + URL + "\",\"refresh\":true}"));
    }

    private ResultActions importImage(String authorization) throws Exception {
        return mvc.perform(multipart("/api/postings/import-image").header(AUTHORIZATION, authorization)
                .file(new MockMultipartFile("image", "posting.png", "image/png", new byte[]{1})));
    }

    private String importImageAndWait(String authorization) throws Exception {
        String location = importImage(authorization).andExpect(status().isAccepted())
                .andReturn().getResponse().getHeader(LOCATION);
        for (int attempt = 0; attempt < 100; attempt++) {
            String body = mvc.perform(get(location).header(AUTHORIZATION, authorization)).andExpect(status().isOk())
                    .andReturn().getResponse().getContentAsString();
            if ("COMPLETED".equals(JsonPath.read(body, "$.status"))) {
                return location;
            }
            Thread.sleep(10);
        }
        throw new AssertionError("이미지 작업이 완료되지 않았습니다.");
    }

    private ResultMatcher rateLimited() {
        return result -> {
            status().isTooManyRequests().match(result);
            header().exists(RETRY_AFTER).match(result);
            int wait = Integer.parseInt(result.getResponse().getHeader(RETRY_AFTER));
            assertTrue(wait >= 1 && wait <= 60);
            jsonPath("$.error").value("TOO_MANY_REQUESTS").match(result);
            jsonPath("$.message").value("요청이 너무 많아요. 잠시 후 다시 시도해 주세요.").match(result);
        };
    }
}
