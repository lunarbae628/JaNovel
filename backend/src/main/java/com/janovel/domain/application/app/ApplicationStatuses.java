package com.janovel.domain.application.app;

import com.janovel.domain.application.dto.ApplicationStatusInput;
import com.janovel.domain.application.dto.ApplicationStatusView;
import com.janovel.domain.application.exception.ApplicationErrorCode;
import com.janovel.global.exception.CustomException;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ApplicationStatuses {

    private static final int MAX_STATUSES = 30;

    private final JdbcClient jdbc;

    public ApplicationStatuses(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional
    public List<ApplicationStatusView> list(long userId) {
        initialize(userId);
        return listCurrent(userId);
    }

    @Transactional
    public ApplicationStatusView add(long userId, ApplicationStatusInput input) {
        initialize(userId);
        var statuses = listCurrent(userId);
        if (statuses.size() >= MAX_STATUSES) {
            throw new CustomException(ApplicationErrorCode.STATUS_LIMIT_EXCEEDED);
        }
        requireUniqueName(statuses, 0, input.name());
        return jdbc.sql("""
                INSERT INTO application_statuses (user_id, name, color, "group", position)
                SELECT :userId, :name, :color, :group, max(position) + 1
                FROM application_statuses WHERE user_id = :userId
                RETURNING id, name, color, "group", 0 AS application_count
                """).param("userId", userId).param("name", input.name()).param("color", input.color())
                .param("group", input.group()).query(ApplicationStatusView.class).single();
    }

    @Transactional
    public ApplicationStatusView update(long userId, long id, ApplicationStatusInput input) {
        lockAccount(userId);
        var statuses = listCurrent(userId);
        int count = find(statuses, id).applicationCount();
        requireUniqueName(statuses, id, input.name());
        jdbc.sql("""
                UPDATE application_statuses SET name = :name, color = :color, "group" = :group
                WHERE user_id = :userId AND id = :id
                """).param("userId", userId).param("id", id).param("name", input.name()).param("color", input.color())
                .param("group", input.group()).update();
        return new ApplicationStatusView(id, input.name(), input.color(), input.group(), count);
    }

    @Transactional
    public List<ApplicationStatusView> reorder(long userId, List<Long> ids) {
        initialize(userId);
        var statuses = listCurrent(userId);
        var current = statuses.stream().map(ApplicationStatusView::id).toList();
        if (ids.size() != current.size() || !new HashSet<>(ids).equals(Set.copyOf(current))) {
            throw new CustomException(ApplicationErrorCode.STATUS_ORDER_MISMATCH);
        }
        jdbc.sql("SET CONSTRAINTS application_statuses_user_id_position_key DEFERRED").update();
        for (int index = 0; index < ids.size(); index++) {
            jdbc.sql("UPDATE application_statuses SET position = :position WHERE user_id = :userId AND id = :id")
                    .param("position", index + 1).param("userId", userId).param("id", ids.get(index)).update();
        }
        jdbc.sql("SET CONSTRAINTS application_statuses_user_id_position_key IMMEDIATE").update();
        return listCurrent(userId);
    }

    @Transactional
    public void delete(long userId, long id, Long moveTo) {
        lockAccount(userId);
        var statuses = listCurrent(userId);
        var status = find(statuses, id);
        if (statuses.size() == 1) {
            throw new CustomException(ApplicationErrorCode.STATUS_LAST_ONE);
        }
        if (status.applicationCount() > 0) {
            if (moveTo == null || moveTo == id) {
                throw new CustomException(ApplicationErrorCode.STATUS_MOVE_REQUIRED);
            }
            find(statuses, moveTo);
            jdbc.sql("""
                    UPDATE applications SET status_id = :moveTo, version = version + 1
                    WHERE user_id = :userId AND status_id = :id
                    """).param("moveTo", moveTo).param("userId", userId).param("id", id).update();
        }
        jdbc.sql("DELETE FROM application_statuses WHERE user_id = :userId AND id = :id")
                .param("userId", userId).param("id", id).update();
    }

    long defaultId(long userId) {
        initialize(userId);
        return jdbc.sql("""
                SELECT id FROM application_statuses WHERE user_id = :userId
                ORDER BY ("group" = 'not_started') DESC, position LIMIT 1
                """).param("userId", userId).query(Long.class).single();
    }

    void lockAccount(long userId) {
        jdbc.sql("SELECT id FROM users WHERE id = :userId FOR UPDATE")
                .param("userId", userId).query(Long.class).single();
    }

    void requireAssignable(long userId, long id) {
        boolean exists = jdbc.sql("""
                SELECT EXISTS (SELECT 1 FROM application_statuses WHERE user_id = :userId AND id = :id)
                """).param("userId", userId).param("id", id).query(Boolean.class).single();
        if (!exists) {
            throw new CustomException(ApplicationErrorCode.STATUS_NOT_ASSIGNABLE);
        }
    }

    private void initialize(long userId) {
        lockAccount(userId);
        jdbc.sql("""
                INSERT INTO application_statuses (user_id, name, color, "group", position)
                SELECT :userId, defaults.name, defaults.color, defaults.status_group, defaults.position
                FROM (VALUES ('관심', 'gray', 'not_started', 1),
                             ('작성 중', 'ochre', 'in_progress', 2),
                             ('서류 제출', 'blue', 'in_progress', 3),
                             ('서류 합격', 'purple', 'in_progress', 4),
                             ('면접 합격', 'purple', 'in_progress', 5),
                             ('최종 합격', 'green', 'done', 6),
                             ('서류 불합격', 'red', 'done', 7),
                             ('면접 불합격', 'red', 'done', 8),
                             ('지원 취소', 'gray', 'done', 9)) AS defaults(name, color, status_group, position)
                WHERE NOT EXISTS (SELECT 1 FROM application_statuses WHERE user_id = :userId)
                """).param("userId", userId).update();
    }

    private List<ApplicationStatusView> listCurrent(long userId) {
        return jdbc.sql("""
                SELECT s.id, s.name, s.color, s."group", count(a.id)::integer AS application_count
                FROM application_statuses s
                LEFT JOIN applications a ON a.user_id = s.user_id AND a.status_id = s.id
                WHERE s.user_id = :userId
                GROUP BY s.id
                ORDER BY s.position
                """).param("userId", userId).query(ApplicationStatusView.class).list();
    }

    private static ApplicationStatusView find(List<ApplicationStatusView> statuses, long id) {
        return statuses.stream().filter(status -> status.id() == id).findFirst()
                .orElseThrow(() -> new CustomException(ApplicationErrorCode.STATUS_NOT_FOUND));
    }

    private static void requireUniqueName(List<ApplicationStatusView> statuses, long id, String name) {
        if (statuses.stream().anyMatch(status -> status.id() != id && status.name().equals(name))) {
            throw new CustomException(ApplicationErrorCode.STATUS_NAME_DUPLICATE);
        }
    }
}
