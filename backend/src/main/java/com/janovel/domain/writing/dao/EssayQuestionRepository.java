package com.janovel.domain.writing.dao;

import com.janovel.domain.writing.entity.EssayQuestion;
import com.janovel.domain.writing.entity.QuestionSet.Kind;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface EssayQuestionRepository extends JpaRepository<EssayQuestion, Long> {

    List<EssayQuestion> findAllBySetIdOrderByPosition(long setId);

    Optional<EssayQuestion> findByIdAndSetId(long id, long setId);

    Optional<EssayQuestion> findByIdAndSetUserId(long id, long userId);

    @Query("select q.set.id from EssayQuestion q where q.id = :questionId and q.set.userId = :userId")
    Optional<Long> findSetIdByQuestionAndOwner(@Param("questionId") long questionId, @Param("userId") long userId);

    long countBySetId(long setId);

    @Query("""
            select q.set.id as setId, count(q) as questionCount from EssayQuestion q
            where q.set.userId = :userId and q.set.kind = :kind group by q.set.id
            """)
    List<SetQuestionCount> countByUserAndKind(long userId, Kind kind);

    interface SetQuestionCount {
        long getSetId();
        long getQuestionCount();
    }

    @Query("select coalesce(max(q.position), 0) from EssayQuestion q where q.set.id = :setId")
    int maxPosition(@Param("setId") long setId);

    /** 순번에 유니크 인덱스가 있어 재배치 전에 음수로 비워 둔다. 영속성 컨텍스트도 함께 비운다. */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("update EssayQuestion q set q.position = -q.position where q.set.id = :setId")
    void negatePositions(@Param("setId") long setId);

    /**
     * 버전·스냅샷·제출본은 DB의 `ON DELETE CASCADE`로 지운다. 같은 트랜잭션에 읽어 둔 버전이
     * 지운 문항을 가리키지 않도록 영속성 컨텍스트를 비운다.
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("delete from EssayQuestion q where q.id = :id")
    void deleteDirectly(@Param("id") long id);
}
