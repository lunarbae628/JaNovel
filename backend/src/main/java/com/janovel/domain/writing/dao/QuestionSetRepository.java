package com.janovel.domain.writing.dao;

import com.janovel.domain.writing.entity.QuestionSet;
import com.janovel.domain.writing.entity.QuestionSet.Kind;
import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;

public interface QuestionSetRepository extends JpaRepository<QuestionSet, Long> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<QuestionSet> findWithLockByApplicationIdAndUserId(long applicationId, long userId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<QuestionSet> findWithLockByIdAndUserId(long id, long userId);

    Optional<QuestionSet> findByApplicationIdAndUserId(long applicationId, long userId);

    List<QuestionSet> findAllByUserIdAndKind(long userId, Kind kind);
}
