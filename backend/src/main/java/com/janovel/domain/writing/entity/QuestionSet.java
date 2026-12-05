package com.janovel.domain.writing.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.EnumeratedValue;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

@Entity
@Table(name = "question_sets")
public class QuestionSet {

    public enum Kind {
        APPLICATION("application"),
        TEMPLATE("template");

        @EnumeratedValue
        private final String databaseValue;

        Kind(String databaseValue) {
            this.databaseValue = databaseValue;
        }
    }

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "user_id", nullable = false)
    private long userId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private Kind kind;

    @Column(name = "application_id")
    private Long applicationId;

    @Column(nullable = false)
    private long version;

    @Column(name = "last_question_id")
    private Long lastQuestionId;

    protected QuestionSet() {
    }

    public QuestionSet(long userId, Kind kind, Long applicationId) {
        this.userId = userId;
        this.kind = kind;
        this.applicationId = applicationId;
    }

    public Long getId() {
        return id;
    }

    public Kind getKind() {
        return kind;
    }

    public Long getApplicationId() {
        return applicationId;
    }

    public long getVersion() {
        return version;
    }

    public void increaseVersion() {
        version++;
    }

    public Long getLastQuestionId() {
        return lastQuestionId;
    }

    public void setLastQuestionId(Long lastQuestionId) {
        this.lastQuestionId = lastQuestionId;
    }
}
