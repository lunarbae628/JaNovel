package com.janovel.domain.chat.client;

import com.janovel.domain.chat.dto.ExperienceCandidate;
import com.janovel.domain.chat.dto.WritingFeedback;
import java.util.List;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

public class PreviewChatModel implements ChatModel {

    private static final String ASK_RESULT = "그 경험의 결과를 수치로 설명해 주실 수 있나요?";
    private static final Pattern NUMBER = Pattern.compile("(?<![\\p{L}\\p{N}])\\d");
    private static final Pattern WRITING_REQUEST = Pattern.compile("다듬|수정|고쳐|바꿔|바꾸|줄여|줄이|늘려|써 줘|써줘|보완|강조|맞춤법");
    private static final Pattern EXPERIENCE_RESULT = Pattern.compile("줄였|줄인|늘렸|개선했|해결했|낮췄|높였|단축했|감소했|절감했|달성했");
    private static final Pattern SENSITIVE = Pattern.compile("건강|질병|진단|가족|연애|종교|정치|계좌|대출|재산|연락처|전화번호|주민등록|이메일|@|\\d{2,3}-\\d{3,4}-\\d{4}");

    private final JsonMapper json;

    public PreviewChatModel(JsonMapper json) {
        this.json = json;
    }

    @Override
    public String responder() {
        return "preview";
    }

    @Override
    public ModelReply reply(ChatPrompt prompt) {
        var materials = json.readTree(prompt.materials());
        if (prompt.kind().equals("draft")) {
            String candidate = materials.path("experiences").valueStream()
                    .map(this::experienceParagraph).collect(Collectors.joining("\n"));
            return new ModelReply("고른 경험의 상황, 한 일, 결과 순서로 초안을 만들었어요.", candidate, List.of());
        }
        String request = prompt.request().strip();
        if (prompt.action() != null) {
            String body = materials.path("baseText").asString("");
            if ("extract".equals(prompt.action())) {
                if (body.isBlank() || SENSITIVE.matcher(body).find()) {
                    return new ModelReply("예시로 정리할 경험이 없어요.", "", List.of());
                }
                String title = body.strip().lines().findFirst().orElseThrow();
                var candidate = new ExperienceCandidate("", "experience", title, "", "", "", "", body.strip(), "", "");
                return new ModelReply("본문을 한 가지 경험으로 묶은 예시예요.", "", List.of(candidate));
            }
            if ("proofread".equals(prompt.action())) {
                String fixed = body.replace("할수", "할 수").replace("됬", "됐");
                return fixed.equals(body) ? new ModelReply("예시 검사에서 발견한 오탈자가 없어요.", "", List.of())
                        : new ModelReply("맞춤법과 띄어쓰기를 살펴봤어요.", fixed, List.of());
            }
            if ("answer".equals(prompt.action())) {
                int start = request.lastIndexOf("\n답변: ");
                String answer = start < 0 ? request : request.substring(start + "\n답변: ".length());
                return new ModelReply("답변을 덧붙인 예시예요.", body + " " + answer, List.of());
            }
            var checks = materials.path("previousFeedback").valueStream().map(previous ->
                    new WritingFeedback.Check(previous.path("title").asString(),
                            !body.contains(previous.path("quote").asString()))).toList();
            String quote = body.lines().filter(line -> !line.isBlank()).findFirst().orElse(body).strip();
            if (body.indexOf(quote) != body.lastIndexOf(quote)) quote = body.strip();
            var point = new WritingFeedback.Point("ask", "내 역할", quote,
                    "직접 내린 판단을 더하면 팀의 성과와 내 역할을 구분할 수 있어요.", "직접 결정한 일은 무엇인가요?", "");
            return new ModelReply("본인이 한 일에 초점을 맞춰 볼까요?", "", List.of(), null,
                    new WritingFeedback(List.of(point), checks));
        }
        var history = prompt.history();
        boolean followingUp = history.size() >= 2 && history.getLast().role().equals("assistant")
                && history.getLast().text().equals(ASK_RESULT) && history.get(history.size() - 2).role().equals("user");
        if (prompt.kind().equals("experience") || followingUp
                || !WRITING_REQUEST.matcher(request).find() && EXPERIENCE_RESULT.matcher(request).find()) {
            return summarizeExperience(request, followingUp ? history.get(history.size() - 2).text().strip() : request,
                    materials.path("storedExperienceTitles"));
        }

        String baseText = materials.path("baseText").asString("").strip();
        if (baseText.isEmpty()) {
            return new ModelReply("본문을 쓰면 수정안을 보여 드릴게요.", "", List.of());
        }
        String candidate = baseText.replace("그래서 ", "").replace("하고 싶습니다.", "하겠습니다.")
                .replace("되었습니다", "됐습니다").replace("하였습니다", "했습니다").replace("분석해 보니", "확인해 보니");
        if (candidate.equals(baseText)) {
            candidate += " 이 경험을 입사 후에도 이어 가겠습니다.";
        }
        return new ModelReply("문장 끝을 다짐으로 바꾸고 군더더기를 덜어 냈어요.", candidate, List.of());
    }

    private String experienceParagraph(JsonNode experience) {
        String title = experience.path("title").asString("");
        String facts = Stream.of("situation", "action", "result")
                .map(field -> experience.path(field).asString(""))
                .filter(value -> !value.isBlank()).collect(Collectors.joining(" "));
        String content = experience.path("content").asString("");
        if (facts.isEmpty()) {
            return content.isBlank() ? title : content;
        }
        return title + " 경험입니다. " + facts;
    }

    private ModelReply summarizeExperience(String request, String title, JsonNode storedTitles) {
        if (SENSITIVE.matcher(request).find() || SENSITIVE.matcher(title).find()) {
            return new ModelReply("지원서에 쓸 업무나 프로젝트 경험을 알려 주세요.", "", List.of());
        }
        if (!NUMBER.matcher(request).find()) {
            return new ModelReply(ASK_RESULT, "", List.of());
        }
        boolean alreadyStored = storedTitles.valueStream().map(item -> item.path("title").asString(""))
                .anyMatch(title::equals);
        if (alreadyStored) {
            return new ModelReply("같은 제목의 경험이 이미 있어요.", "", List.of());
        }
        var candidate = new ExperienceCandidate("", "experience", title, "", "", "", "", "", request, "");
        return new ModelReply("말씀하신 결과를 경험으로 정리했어요.", "", List.of(candidate));
    }
}
