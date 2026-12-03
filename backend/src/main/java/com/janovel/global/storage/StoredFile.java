package com.janovel.global.storage;

import java.util.UUID;

public record StoredFile(UUID id, long userId, String objectKey, String contentType, long sizeBytes, String status) {
}
