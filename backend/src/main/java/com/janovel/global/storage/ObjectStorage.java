package com.janovel.global.storage;

import java.io.InputStream;
import java.net.URI;
import java.time.Duration;

/** 파일 본문을 두는 객체 저장소. */
public interface ObjectStorage {

    void put(String key, String contentType, long size, InputStream body);

    /** 없는 객체를 지워도 성공으로 본다. */
    void delete(String key);

    /** 브라우저가 바로 받을 수 있는 서명된 GET 주소를 만든다. */
    URI presignGet(String key, Duration ttl);

    /** 버킷이 없으면 만든다. */
    void ensureBucket();
}
