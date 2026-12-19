package app.howuliking;

import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.MediaType;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class ApiDiagnosticsTest extends AppFlowFixture {
    @Test
    void assignsItsOwnTraceAndRequestIdToUnauthorizedApiResponses() throws Exception {
        String forged = "11111111111111111111111111111111";
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/v1/me"))
                .header("traceparent", "00-" + forged + "-2222222222222222-01").build();
        var response = uploadHttp.send(request, HttpResponse.BodyHandlers.discarding());
        assertThat(response.statusCode()).isEqualTo(401);
        assertThat(response.headers().firstValue("X-Request-ID").orElseThrow()).matches("[0-9a-f-]{36}");
        assertThat(response.headers().firstValue("X-Trace-ID").orElseThrow()).matches("[0-9a-f]{32}").isNotEqualTo(forged);
    }

    @Test
    void prometheusRequiresItsDedicatedScrapeToken() throws Exception {
        String url = "http://127.0.0.1:" + port + "/actuator/prometheus";
        var request = HttpRequest.newBuilder(URI.create(url));
        var unauthorized = uploadHttp.send(request.build(), HttpResponse.BodyHandlers.discarding());
        assertThat(unauthorized.statusCode()).isEqualTo(403);
        var wrongToken = uploadHttp.send(request.header("Authorization", "Bearer wrong-token").build(),
                HttpResponse.BodyHandlers.discarding());
        assertThat(wrongToken.statusCode()).isEqualTo(403);
        var scrape = uploadHttp.send(request.setHeader("Authorization", "Bearer metrics-fixture-only").build(),
                HttpResponse.BodyHandlers.ofString());
        assertThat(scrape.statusCode()).isEqualTo(200);
        assertThat(scrape.body()).contains("jvm_memory_used_bytes", "http_server_requests_seconds_bucket",
                "rating_photo_upload_dispatch_delay_seconds_bucket", "rating_photo_upload_completion_seconds_bucket");
    }

    @Test
    void mobileDiagnosticsRequireConsentAndWithdrawalRemovesExistingBatches() throws Exception {
        UUID owner = profile("diagnosticsfixture");
        String consent = "/v1/me/diagnostics-consent";
        String diagnostics = "/v1/diagnostics/mobile";
        var batch = post(diagnostics).with(as(owner)).contentType(MediaType.APPLICATION_JSON).content("""
                {"id":"%s","events":[{"operation":"PHOTO_PUT","outcome":"HTTP_ERROR","durationMs":83,"status":503}]}
                """.formatted(UUID.randomUUID()));
        http.perform(get(consent).with(as(owner))).andExpect(status().isOk()).andExpect(jsonPath("$.enabled").value(false));
        http.perform(batch).andExpect(status().isForbidden());
        performJson(put(consent).with(as(owner)), """
                        {"enabled":true,"noticeVersion":1}
                        """).andExpect(status().isNoContent());
        performJson(post(diagnostics).with(as(owner)), " ".repeat(16_385)).andExpect(status().is(413));
        http.perform(batch).andExpect(status().isNoContent());
        http.perform(batch).andExpect(status().isNoContent());
        assertThat(jdbc.sql("select count(*) from mobile_diagnostics_batches where account_id = :account")
                .param("account", owner).query(Integer.class).single()).isEqualTo(1);
        for (int i = 0; i < 5; i++) {
            performJson(post(diagnostics).with(as(owner)), """
                    {"id":"%s","events":[{"operation":"PHOTO_PUT","outcome":"HTTP_ERROR","durationMs":83,"status":503}]}
                    """.formatted(UUID.randomUUID())).andExpect(status().is(i < 4 ? 204 : 429));
        }
        http.perform(batch).andExpect(status().isNoContent());
        assertThat(jdbc.sql("select count(*) from mobile_diagnostics_batches where account_id = :account")
                .param("account", owner).query(Integer.class).single()).isEqualTo(5);
        performJson(put(consent).with(as(owner)), """
                        {"enabled":false,"noticeVersion":1}
                        """).andExpect(status().isNoContent());
        http.perform(batch).andExpect(status().isForbidden());
        assertThat(jdbc.sql("select count(*) from mobile_diagnostics_batches where account_id = :account")
                .param("account", owner).query(Integer.class).single()).isZero();
    }

    @Test
    void emptyHomeCanLoadButFriendsRequireTheCurrentTerms() throws Exception {
        UUID id = profile("friendsterms");
        jdbc.sql("update accounts set accepted_terms_version=1 where id=:id").param("id", id).update();
        http.perform(get("/v1/me").with(as(id))).andExpect(status().isOk())
                .andExpect(jsonPath("$.acceptedTermsVersion").value(1));
        http.perform(get("/v1/activity/feed").param("view", "ACTIVE_VOTING").with(as(id)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").isEmpty());
        http.perform(get("/v1/friends/page").with(as(id)))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("TERMS_REQUIRED"));
        acceptTerms(id);
        http.perform(get("/v1/friends/page").with(as(id))).andExpect(status().isOk());
    }

    @Test
    void consentIsRequiredForContentAndLegalPagesAndLinkFilesArePublic() throws Exception {
        UUID id = UUID.randomUUID();
        var profile = patch("/v1/me").with(as(id)).contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"username":"termsfixture","displayName":"Terms Fixture"}
                    """);
        http.perform(profile).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("TERMS_REQUIRED"));
        http.perform(reserveUpload(id, UUID.randomUUID(), "AVATAR", new byte[]{0}, null))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("TERMS_REQUIRED"));
        performJson(post("/v1/templates").with(as(id)), """
                    {"name":"Karaoke","questions":["Stage presence"]}
                    """).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("TERMS_REQUIRED"));
        jdbc.sql("update accounts set accepted_terms_version=1, accepted_terms_at=now() where id=:id")
                .param("id", id).update();
        http.perform(profile).andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("TERMS_REQUIRED"));
        performJson(put("/v1/me/terms").with(as(id)), """
                    {"version":1}
                    """).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("TERMS_VERSION_CHANGED"));
        acceptTerms(id);
        acceptTerms(id);
        http.perform(profile).andExpect(status().isOk()).andExpect(jsonPath("$.acceptedTermsVersion").value(2));
        performJson(post("/v1/templates").with(as(id)), """
                    {"name":"Party","questions":["Rate my—face"]}
                    """).andExpect(status().is(422)).andExpect(jsonPath("$.code").value("TEXT_FLAGGED"));
        http.perform(get("/")).andExpect(status().isOk())
                .andExpect(content().string(containsString("Rate things with friends")))
                .andExpect(content().string(containsString("Get help or report a concern")));
        http.perform(get("/child-safety")).andExpect(status().isOk())
                .andExpect(content().string(containsString("child sexual abuse and exploitation")))
                .andExpect(content().string(containsString("href=\"/support\"")));
        http.perform(get("/terms")).andExpect(status().isOk())
                .andExpect(content().string(containsString("Version 2")));
        for (String page : new String[]{"/support", "/delete-account", "/privacy"}) {
            http.perform(get(page)).andExpect(status().isOk())
                    .andExpect(content().string(containsString("Email support is unavailable")))
                    .andExpect(content().string(org.hamcrest.Matchers.not(containsString("mailto:"))));
        }
        http.perform(get("/.well-known/assetlinks.json")).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].target.package_name").value("com.howuliking.app.dev"))
                .andExpect(jsonPath("$[0].target.sha256_cert_fingerprints[0]").value("AB:".repeat(31) + "AB"));
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void requestCompletionLogsOnlyTheMappedRouteAndCorrelatesWithTheResponse(CapturedOutput output) throws Exception {
        UUID reader = profile("requestlogs");
        String token = "private-fixture-segment";
        var denied = http.perform(post("/v1/friend-links/{token}/accept", token).with(as(reader))
                .param("search", "private-fixture-search").header("X-Request-ID", "private-fixture-header"))
                .andExpect(status().isNotFound()).andReturn();
        String id = denied.getResponse().getHeader("X-Request-ID");
        String requestLogs = String.join("\n", output.getAll().lines().filter(line -> line.contains("API request completed")).toList());
        assertThat(requestLogs).containsPattern("requestId=" + id + ".*method=POST, route=/v1/friend-links/\\{token\\}/accept, status=404, durationMs=\\d+")
                .doesNotContain(reader.toString(), token, "private-fixture-search", "private-fixture-header");
    }
}
