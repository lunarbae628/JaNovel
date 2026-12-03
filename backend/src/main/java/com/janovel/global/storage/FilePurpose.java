package com.janovel.global.storage;

public enum FilePurpose {
    INTERVIEW_RECORDING("interview_recording");

    private final String value;

    FilePurpose(String value) {
        this.value = value;
    }

    /** {@code stored_files.purpose}와 객체 키에 쓰는 값. */
    public String value() {
        return value;
    }
}
