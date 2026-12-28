package com.janovel.domain.interview.api;

import static io.swagger.v3.oas.annotations.enums.ParameterIn.HEADER;

import com.janovel.domain.interview.app.InterviewResumes;
import com.janovel.domain.interview.dto.InterviewResume;
import com.janovel.domain.interview.exception.InterviewErrorCode;
import com.janovel.global.openapi.OpenApiConfig;
import com.janovel.global.exception.CustomException;
import com.janovel.global.security.LoginUser;
import com.janovel.global.web.EntityVersion;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "면접 준비")
@SecurityRequirement(name = OpenApiConfig.BEARER_JWT)
@RestController
@RequestMapping("/api")
public class ResumeController {
    private static final String DEFAULT = "/resume";
    private static final String SUBMITTED = "/applications/{id}/interview/resume";
    private final InterviewResumes resumes;

    public ResumeController(InterviewResumes resumes) { this.resumes = resumes; }

    @Operation(summary = "기본 또는 제출 이력서 조회", description = "저장한 텍스트와 버전을 반환한다. 처음에는 빈 본문과 버전 0이다.")
    @ApiResponse(responseCode = "200", description = "이력서 본문과 버전")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED. 로그인 필요")
    @ApiResponse(responseCode = "404", description = "APPLICATION_NOT_FOUND. 지원 건을 찾을 수 없음")
    @GetMapping({DEFAULT, SUBMITTED})
    public ResponseEntity<InterviewResume> resume(@LoginUser long userId, @PathVariable(required=false) Long id) {
        return resumeResponse(resumes.get(userId, id));
    }

    @Operation(summary = "면접 이력서 저장 또는 삭제", description = "본문 저장 또는 기본 이력서 복사. 같은 지원 건의 회차들이 공유한다. 빈 문자열은 내용을 지운다.")
    @ApiResponse(responseCode = "200", description = "저장한 이력서와 새 버전")
    @ApiResponse(responseCode = "400", description = "INVALID_REQUEST 또는 INVALID_VERSION. 잘못된 본문이나 버전")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED. 로그인 필요")
    @ApiResponse(responseCode = "404", description = "APPLICATION_NOT_FOUND. 지원 건을 찾을 수 없음")
    @ApiResponse(responseCode = "409", description = "INTERVIEW_MATERIAL_CHANGED. 이력서가 먼저 변경됨")
    @PutMapping(path={DEFAULT, SUBMITTED}, consumes="application/json")
    public ResponseEntity<InterviewResume> saveResume(@LoginUser long userId, @PathVariable(required=false) Long id,
            @Parameter(in = HEADER, name = "If-Match", required = true, description = "이력서 조회 버전")
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @Valid @RequestBody InterviewResume.Write request) {
        return resumeResponse(resumes.save(userId, id, requiredVersion(ifMatch), request, null));
    }

    private static ResponseEntity<InterviewResume> resumeResponse(InterviewResume resume) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).eTag(EntityVersion.tag(resume.version())).body(resume);
    }

    @Operation(summary = "기본 또는 제출 이력서 PDF 저장", description = "10MB 이하의 PDF와 사용자가 확인한 본문을 저장한다.")
    @ApiResponse(responseCode = "200", description = "저장한 본문, 원본 주소와 새 버전")
    @ApiResponse(responseCode = "400", description = "INVALID_RESUME 또는 INVALID_VERSION. 파일, 본문 또는 버전 오류")
    @ApiResponse(responseCode = "401", description = "AUTH_REQUIRED. 로그인 필요")
    @ApiResponse(responseCode = "404", description = "APPLICATION_NOT_FOUND. 지원 건 없음")
    @ApiResponse(responseCode = "409", description = "INTERVIEW_MATERIAL_CHANGED. 이력서가 먼저 변경됨")
    @ApiResponse(responseCode = "413", description = "파일 용량 초과")
    @ApiResponse(responseCode = "503", description = "이력서 저장소 사용 불가")
    @PutMapping(path={DEFAULT, SUBMITTED}, consumes="multipart/form-data")
    public ResponseEntity<InterviewResume> upload(@LoginUser long userId, @PathVariable(required=false) Long id,
            @Parameter(in = HEADER, name = "If-Match", required = true, description = "이력서 조회 버전")
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @RequestParam("body") String body, @RequestParam("file") MultipartFile file) {
        return resumeResponse(resumes.save(userId, id, requiredVersion(ifMatch), new InterviewResume.Write(body, null), file));
    }

    private static Long requiredVersion(String ifMatch) {
        var version=EntityVersion.parse(ifMatch,InterviewErrorCode.INVALID_VERSION);
        if(version==null)throw new CustomException(InterviewErrorCode.INVALID_VERSION);
        return version;
    }
}
