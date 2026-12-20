package com.janovel.global.openapi;

import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.janovel.TestUsers;
import com.janovel.TestcontainersConfiguration;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.MockMvc;

@Import({TestcontainersConfiguration.class, TestUsers.class})
@SpringBootTest
@AutoConfigureMockMvc
class IfMatchOpenApiTests {

    @Autowired
    private MockMvc mvc;

    @ParameterizedTest(name = "{0} {1}의 If-Match 필수 여부는 {2}다")
    @CsvSource({
            "put,    /api/admin/members/{id}/quota, true, MEMBER_QUOTA_CONFLICT",
            "put,    /api/applications/{id}, false, APPLICATION_CONFLICT",
            "delete, /api/applications/{id}/insight/mine, true, INSIGHT_CONFLICT",
            "put,    /api/applications/{id}/status, false, APPLICATION_CONFLICT",
            "put,    /api/applications/{id}/sections, false, APPLICATION_CONFLICT",
            "put,    /api/applications/{id}/stages, false, APPLICATION_CONFLICT",
            "delete, /api/applications/{id}, false, APPLICATION_CONFLICT",
            "post,   /api/applications/{applicationId}/questions, false, QUESTION_SET_CONFLICT",
            "put,    /api/applications/{applicationId}/questions/{questionId}, false, QUESTION_SET_CONFLICT",
            "delete, /api/applications/{applicationId}/questions/{questionId}, false, QUESTION_SET_CONFLICT",
            "put,    /api/applications/{applicationId}/questions/order, false, QUESTION_SET_CONFLICT",
            "post,   /api/me/essay-template/questions, true, QUESTION_SET_CONFLICT",
            "put,    /api/me/essay-template/questions/{questionId}, true, QUESTION_SET_CONFLICT",
            "delete, /api/me/essay-template/questions/{questionId}, true, QUESTION_SET_CONFLICT",
            "put,    /api/me/essay-template/questions/order, true, QUESTION_SET_CONFLICT",
            "put,    /api/questions/{questionId}/submission, true, SUBMISSION_CONFLICT",
            "delete, /api/questions/{questionId}/submission, true, SUBMISSION_CONFLICT",
            "put,    /api/applications/{id}/interview/questions/{clientId}/recording, true, RECORDING_CONFLICT",
            "delete, /api/applications/{id}/interview/questions/{clientId}/recording, true, RECORDING_CONFLICT",
            "put,    /api/schedule-items/{clientId}/occurrences/{date}, true, SCHEDULE_CONFLICT",
            "put,    /api/schedule-items/{clientId}, true, SCHEDULE_CONFLICT",
            "delete, /api/schedule-items/{clientId}, true, SCHEDULE_CONFLICT",
            "put,    /api/experiences/{clientId}, true, EXPERIENCE_CONFLICT",
            "delete, /api/experiences/{clientId}, true, EXPERIENCE_CONFLICT",
            "put,    /api/applications/{id}/interview, true, INTERVIEW_CONFLICT",
            "put,    /api/me/settings, true, SETTINGS_CONFLICT"
    })
    @DisplayName("OpenAPI에 If-Match 헤더의 필수 여부와 버전 오류 코드를 표시한다")
    void documentsIfMatch(String method, String path, boolean required, String conflict) throws Exception {
        String operation = "$.paths['" + path + "']." + method;
        String header = operation + ".parameters[?(@.name == 'If-Match' && @.in == 'header')]";
        String invalid = path.endsWith("/recording") ? "INVALID_RECORDING_VERSION" : "INVALID_VERSION";
        mvc.perform(get("/v3/api-docs")).andExpect(status().isOk())
                .andExpect(jsonPath(header + ".required").value(contains(required)))
                .andExpect(jsonPath(operation + ".description").value(containsString("If-Match")))
                .andExpect(jsonPath(operation + ".responses['400'].description").value(containsString(invalid)))
                .andExpect(jsonPath(operation + ".responses['409'].description").value(containsString(conflict)));
    }
}
