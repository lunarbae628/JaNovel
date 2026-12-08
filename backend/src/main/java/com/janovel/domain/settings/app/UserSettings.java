package com.janovel.domain.settings.app;

import com.janovel.domain.settings.dto.SettingsView;
import com.janovel.domain.settings.dto.SettingsWrite;
import com.janovel.domain.settings.exception.SettingsErrorCode;
import com.janovel.global.exception.CustomException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

@Service
public class UserSettings {

    private final JdbcClient jdbc;

    public UserSettings(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public SettingsView find(long userId) {
        return jdbc.sql("""
                SELECT target_role, writing_style, version
                FROM user_settings
                WHERE user_id = ?
                """).param(userId)
                .query(SettingsView.class).optional()
                .orElseGet(() -> new SettingsView("", "", 0));
    }

    public SettingsView save(long userId, long version, SettingsWrite request) {
        int saved;
        if (version == 0) {
            saved = jdbc.sql("""
                    INSERT INTO user_settings (user_id, target_role, writing_style, version)
                    VALUES (?, ?, ?, 1)
                    ON CONFLICT (user_id) DO NOTHING
                    """).params(userId, request.targetRole(), request.writingStyle()).update();
        } else {
            saved = jdbc.sql("""
                    UPDATE user_settings
                    SET target_role = ?, writing_style = ?, version = version + 1, updated_at = now()
                    WHERE user_id = ? AND version = ?
                    """).params(request.targetRole(), request.writingStyle(), userId, version).update();
        }
        if (saved == 0) {
            throw new CustomException(SettingsErrorCode.SETTINGS_CONFLICT);
        }
        return new SettingsView(request.targetRole(), request.writingStyle(), version + 1);
    }
}
