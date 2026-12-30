package com.janovel.global.storage;

public enum FilePurpose {
    PORTFOLIO("portfolio"),
    RESUME("resume"),
    INTERVIEW_RECORDING("interview_recording"),
    POSTING_IMAGE("posting_image");

    private final String value;

    FilePurpose(String value) {
        this.value = value;
    }

    /** {@code stored_files.purpose}와 객체 키에 쓰는 값. */
    public String value() {
        return value;
    }
}
