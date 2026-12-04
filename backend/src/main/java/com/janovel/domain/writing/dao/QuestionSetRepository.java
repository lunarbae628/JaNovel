package com.janovel.domain.writing.dao;

import com.janovel.domain.writing.entity.QuestionSet;
import com.janovel.domain.writing.entity.QuestionSet.Kind;
import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface QuestionSetRepository extends JpaRepository<QuestionSet, Long> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<QuestionSet> findWithLockByApplicationIdAndUserId(long applicationId, long userId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<QuestionSet> findWithLockByIdAndUserId(long id, long userId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<QuestionSet> findWithLockByUserIdAndKind(long userId, Kind kind);

    Optional<QuestionSet> findByUserIdAndKind(long userId, Kind kind);

    @Modifying
    @Query(value = """
            INSERT INTO question_sets (user_id, kind) VALUES (:userId, 'template')
            ON CONFLICT (user_id) WHERE kind = 'template' DO NOTHING
            """, nativeQuery = true)
    int insertTemplateIfMissing(@Param("userId") long userId);

    Optional<QuestionSet> findByApplicationIdAndUserId(long applicationId, long userId);

    List<QuestionSet> findAllByUserIdAndKind(long userId, Kind kind);
}
