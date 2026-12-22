package com.janovel.domain.insight.app;

import com.janovel.domain.application.app.ApplicationService.Registered;
import com.janovel.domain.chat.app.AiSubscriptions;
import com.janovel.domain.insight.dto.InsightView;
import com.janovel.domain.insight.dto.PostingInsight;
import com.janovel.domain.insight.exception.InsightErrorCode;
import com.janovel.global.exception.CustomException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.event.TransactionalEventListener;
import tools.jackson.databind.json.JsonMapper;

/** 지원 건의 JaNovel 인사이트를 찾아 보여 주고, 분석을 요청한다. 찾는 순서는 설계 2절이다. */
@Service
public class PostingInsights {

    private final InsightTargets targets;
    private final InsightJobs jobs;
    private final StrategyJobs strategies;
    private final AutomaticInsights automatic;
    private final MyInsights mine;
    private final AiSubscriptions subscriptions;
    private final JdbcClient jdbc;
    private final JsonMapper json;

    public PostingInsights(InsightTargets targets, InsightJobs jobs, MyInsights mine, AiSubscriptions subscriptions,
                           JdbcClient jdbc, JsonMapper json, StrategyJobs strategies, AutomaticInsights automatic) {
        this.automatic = automatic;
        this.strategies = strategies;
        this.targets = targets;
        this.jobs = jobs;
        this.mine = mine;
        this.subscriptions = subscriptions;
        this.jdbc = jdbc;
        this.json = json;
    }

    private record Row(long id, String jobState, String payload, String inputHash, String model,
                       OffsetDateTime generatedAt) {
        boolean active() {
            return "queued".equals(jobState) || "running".equals(jobState);
        }
    }

    /** 보여 줄 행과 그 행이 만들어진 입력의 현재 해시. */
    private record Shown(Row row, boolean shared, String currentHash, Row sharedRow) {
    }

    public InsightView view(long userId, long applicationId) {
        return view(userId, applicationId, Instant.now());
    }

    InsightView view(long userId, long applicationId, Instant now) {
        Optional<InsightTarget> sharedTarget = targets.sharedFor(userId, applicationId);
        var myInsight = mine.find(userId, applicationId).orElse(null);
        if (!subscriptions.isSubscriber(userId)) {
            return new InsightView(new InsightView.Janovel("locked", sharedTarget.isPresent(), false, false, null, null,
                    null, null), myInsight);
        }
        // 등록 응답 직후 대기열에 반영되기 전에도 첫 조회가 폴링을 시작해야 한다.
        boolean scheduling = automatic.pending(applicationId);
        Shown shown = shown(sharedTarget, applicationId);
        Row row = shown.row();
        if (row == null) {
            return new InsightView(new InsightView.Janovel(scheduling ? "queued" : "none", shown.shared(),
                    false, !scheduling, null, null, null, null), myInsight);
        }
        // 전용 결과를 보여 주더라도 새 요청이 공유로 가면 진행·실패·재시도는 공유 작업 기준이다.
        Row job = sharedTarget.isPresent() ? shown.sharedRow() : row;
        String state = scheduling ? "queued" : state(job == null ? row : job);
        boolean inputChanged = row.payload() != null && !row.inputHash().equals(shown.currentHash());
        boolean refreshable = job == null || (!job.active() && InsightJobs.due(job.jobState(), job.payload(),
                job.inputHash(), job.generatedAt() == null ? null : job.generatedAt().toInstant(),
                sharedTarget.map(InsightTarget::inputHash).orElse(shown.currentHash()), now));
        PostingInsight result = row.payload() == null ? null : json.readValue(row.payload(), PostingInsight.class);
        var strategy = result != null && !inputChanged
                ? strategies.view(userId, applicationId, row.id(), row.generatedAt(), "failed".equals(state)) : null;
        if (("queued".equals(state) || "running".equals(state)) && strategy != null && strategy.result() == null) {
            strategy = null;
        }
        return new InsightView(new InsightView.Janovel(state, shown.shared(), inputChanged, !scheduling && refreshable,
                row.generatedAt(), row.model(), result, strategy), myInsight);
    }

    private static String state(Row row) {
        return switch (row.jobState()) {
            case "queued", "running", "failed" -> row.jobState();
            default -> row.payload() == null ? "none" : "done";
        };
    }

    /** 공유에 완료 결과가 있으면 공유, 없으면 전용 결과, 둘 다 없으면 요청이 만들 행(공유 키가 있으면 공유)이다. */
    private Shown shown(Optional<InsightTarget> sharedTarget, long applicationId) {
        Row sharedRow = sharedTarget.flatMap(target -> row("posting_key = :key AND role_key = :role",
                Map.of("key", target.postingKey(), "role", target.roleKey()))).orElse(null);
        Row privateRow = row("application_id = :id", Map.of("id", applicationId)).orElse(null);
        if (sharedRow != null && sharedRow.payload() != null) {
            return new Shown(sharedRow, true, sharedTarget.get().inputHash(), sharedRow);
        }
        if (privateRow != null && privateRow.payload() != null) {
            return new Shown(privateRow, false, privateHash(privateRow), sharedRow);
        }
        if (sharedTarget.isPresent()) {
            return new Shown(sharedRow, true, sharedTarget.get().inputHash(), sharedRow);
        }
        return new Shown(privateRow, false, privateRow == null ? null : privateHash(privateRow), null);
    }

    private String privateHash(Row row) {
        return targets.forRow(row.id()).map(InsightTarget::inputHash).orElse(null);
    }

    private Optional<Row> row(String where, Map<String, Object> params) {
        var statement = jdbc.sql("""
                SELECT id, job_state, payload::text AS payload, input_hash, model, generated_at
                FROM posting_insights WHERE\s""" + where);
        for (var param : params.entrySet()) {
            statement = statement.param(param.getKey(), param.getValue());
        }
        return statement.query((row, index) -> new Row(row.getLong("id"), row.getString("job_state"),
                row.getString("payload"), row.getString("input_hash"), row.getString("model"),
                row.getObject("generated_at", OffsetDateTime.class))).optional();
    }

    /**
     * 분석을 요청한다. 남의 지원 건이면 404, 구독자가 아니면 403, 다시 분석할 조건이 아니면 409다.
     * 새로 시작할 때 하루 한도를 넘으면 `InsightJobs`가 429를 던진다.
     */
    @Transactional
    public InsightView request(long userId, long applicationId) {
        InsightTarget target = targets.resolve(userId, applicationId);
        if (!subscriptions.isSubscriber(userId)) {
            throw new CustomException(InsightErrorCode.INSIGHT_SUBSCRIPTION_REQUIRED);
        }
        start(userId, applicationId, target, false);
        return view(userId, applicationId);
    }

    @TransactionalEventListener
    void afterRegistration(Registered event) {
        automatic.submit(event.applicationId(), () -> {
            long user = event.userId(), app = event.applicationId();
            if (subscriptions.isSubscriber(user)) start(user, app, targets.resolve(user, app), true);
        });
    }

    private void start(long userId, long applicationId, InsightTarget target, boolean onRegistration) {
        var status = jobs.request(userId, target, Instant.now());
        if (!onRegistration && status == InsightJobs.Requested.NOT_DUE) {
            throw new CustomException(InsightErrorCode.INSIGHT_NOT_DUE);
        }
        // 이미 다른 사람이 요청했거나 공유 결과가 최신이어도 이 지원 건의 전략은 따로 준비한다.
        strategies.enqueue(userId, applicationId, target, status != InsightJobs.Requested.NOT_DUE);
    }

    @Transactional
    public InsightView requestStrategy(long userId, long applicationId) {
        var current = view(userId, applicationId).janovel();
        if ("locked".equals(current.state())) {
            throw new CustomException(InsightErrorCode.INSIGHT_SUBSCRIPTION_REQUIRED);
        }
        if (current.strategy() == null || !List.of("none", "stale", "failed").contains(current.strategy().state())) {
            throw new CustomException(InsightErrorCode.INSIGHT_NOT_DUE);
        }
        strategies.enqueue(userId, applicationId, targets.forStrategy(userId, applicationId, current.shared()), false);
        return view(userId, applicationId);
    }

    /** 자소서 작성과 경험 추천에 공통으로 쓴다. 경험 인용, 면접 조언과 출처 URL은 제외한다. */
    public Optional<Map<String, Object>> writingMaterial(long userId, long applicationId) {
        InsightView view = view(userId, applicationId);
        if (view.janovel().result() == null || view.janovel().inputChanged()) {
            return Optional.empty();
        }
        PostingInsight insight = view.janovel().result();
        Map<String, String> names = new LinkedHashMap<>();
        for (var source : insight.sources()) {
            names.put(source.id(), source.publisher() == null || source.publisher().isBlank()
                    ? source.title() : source.title() + " (" + source.publisher() + ")");
        }
        Map<String, Object> material = new LinkedHashMap<>();
        material.put("summary", insight.summary());
        Map<String, Object> company = new LinkedHashMap<>();
        company.put("overview", point(insight.company().overview(), names));
        company.put("recent", points(insight.company().recent(), names));
        material.put("company", company);
        material.put("roleReality", points(insight.roleReality(), names));
        List<Map<String, Object>> signals = new ArrayList<>();
        for (var signal : insight.hiringSignals()) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("signal", signal.signal());
            item.put("reading", signal.reading());
            item.put("postingQuote", signal.postingQuote());
            item.put("sources", sourceNames(signal.sourceIds(), names));
            signals.add(item);
        }
        material.put("hiringSignals", signals);
        List<Map<String, Object>> angles = new ArrayList<>();
        for (var angle : insight.essayAngles()) {
            angles.add(Map.of("competency", angle.competency(), "howToProve", angle.howToProve()));
        }
        material.put("essayAngles", angles);
        material.put("voices", points(insight.voices(), names));
        var strategy = view.janovel().strategy();
        if (strategy != null && strategy.result() != null) {
            var advice = strategy.result();
            material.put("strategy", Map.of("direction", advice.direction(), "strengths", advice.strengths(),
                    "gap", advice.gap(), "writing", advice.writing()));
        }
        return Optional.of(material);
    }

    private static List<Map<String, Object>> points(List<PostingInsight.Point> points, Map<String, String> names) {
        return points.stream().map(point -> point(point, names)).toList();
    }

    private static Map<String, Object> point(PostingInsight.Point point, Map<String, String> names) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("point", point.point());
        item.put("sources", sourceNames(point.sourceIds(), names));
        return item;
    }

    private static List<String> sourceNames(List<String> ids, Map<String, String> names) {
        return ids.stream().map(names::get).filter(name -> name != null).toList();
    }
}
