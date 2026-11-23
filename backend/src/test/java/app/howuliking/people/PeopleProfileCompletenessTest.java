package app.howuliking.people;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.UUID;

import app.howuliking.BetaTestImages;
import tools.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.http.MediaType;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

// Close the scheduled workers and connection pool before the class-scoped database stops.
@Testcontainers
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest
@ActiveProfiles("local")
class PeopleProfileCompletenessTest {
    @Container
    static final PostgreSQLContainer postgres = BetaTestImages.postgres();

    @DynamicPropertySource
    static void connect(DynamicPropertyRegistry properties) {
        properties.add("spring.datasource.url", postgres::getJdbcUrl);
        properties.add("spring.datasource.username", postgres::getUsername);
        properties.add("spring.datasource.password", postgres::getPassword);
        properties.add("spring.flyway.url", postgres::getJdbcUrl);
        properties.add("spring.flyway.user", postgres::getUsername);
        properties.add("spring.flyway.password", postgres::getPassword);
    }

    @Autowired WebApplicationContext context;
    @Autowired JdbcClient jdbc;
    @Autowired ObjectMapper json;
    private MockMvc http;

    @BeforeEach
    void mvc() {
        http = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @Test
    void incompleteAccountsCannotStartRelationshipsAndExistingRowsRecoverAfterSetup() throws Exception {
        UUID sender = incompleteAccount();
        UUID recipient = account("complete_recipient");

        http.perform(post("/v1/friend-requests").with(as(sender)).contentType(MediaType.APPLICATION_JSON)
                .content("{\"recipientId\":\"%s\"}".formatted(recipient)))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("PROFILE_REQUIRED"));
        http.perform(post("/v1/friend-links").with(as(sender)))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("PROFILE_REQUIRED"));
        assertThat(jdbc.sql("select count(*) from friend_requests where sender_id=:sender")
                .param("sender", sender).query(Long.class).single()).isZero();
        assertThat(jdbc.sql("select count(*) from friend_links where creator_id=:sender")
                .param("sender", sender).query(Long.class).single()).isZero();

        UUID friend = incompleteAccount();
        jdbc.sql("insert into friendships(user_id,friend_id) values (:owner,:friend),(:friend,:owner)")
                .param("owner", recipient).param("friend", friend).update();
        http.perform(get("/v1/friends").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(0)));
        http.perform(get("/v1/friends/page").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items", hasSize(0)));

        UUID blocked = incompleteAccount();

        UUID requestSender = account("request_sender");
        UUID requestRecipient = incompleteAccount();
        jdbc.sql("insert into friend_requests(sender_id,recipient_id) values (:sender,:recipient)")
                .param("sender", requestSender).param("recipient", requestRecipient).update();
        http.perform(get("/v1/friend-requests").with(as(requestSender))).andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(0)));
        http.perform(get("/v1/friend-requests/page").with(as(requestSender))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items", hasSize(0)));

        String token = "a".repeat(43);
        UUID linkCreator = incompleteAccount();
        jdbc.sql("insert into friend_links(token_hash,creator_id,expires_at) values (:hash,:creator,now()+interval '1 hour')")
                .param("hash", hash(token)).param("creator", linkCreator).update();
        http.perform(get("/v1/friend-links/{token}", token).with(as(recipient)))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("LINK_UNAVAILABLE"));

        http.perform(put("/v1/blocks/{id}", blocked).with(as(recipient)))
                .andExpect(status().isNoContent());
        http.perform(get("/v1/blocks").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(0)));
        http.perform(get("/v1/blocks/page").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items", hasSize(0)));
        assertThat(jdbc.sql("select count(*) from friendships where (user_id=:owner and friend_id=:friend) or (user_id=:friend and friend_id=:owner)")
                .param("owner", recipient).param("friend", friend).query(Long.class).single()).isEqualTo(2L);

        setup(friend, "recovered_friend");
        setup(blocked, "recovered_blocked");
        setup(requestRecipient, "recovered_request");
        setup(linkCreator, "recovered_link");
        http.perform(get("/v1/friends").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].username").value("recovered_friend"));
        http.perform(get("/v1/friend-requests").with(as(requestSender))).andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].sender.username").value("request_sender"))
                .andExpect(jsonPath("$[0].recipient.username").value("recovered_request"));
        http.perform(get("/v1/blocks").with(as(recipient))).andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].username").value("recovered_blocked"));
        http.perform(get("/v1/friend-links/{token}", token).with(as(recipient)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.username").value("recovered_link"));
        http.perform(post("/v1/friend-links/{token}/accept", token).with(as(sender)))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("PROFILE_REQUIRED"));
        http.perform(post("/v1/friend-links/{token}/accept", token).with(as(recipient)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.username").value("recovered_link"));

        http.perform(delete("/v1/blocks/{id}", blocked).with(as(recipient)))
                .andExpect(status().isNoContent());
    }

    @Test
    void removingAnExistingIncompleteFriendshipStillWorks() throws Exception {
        UUID owner = account("removal_owner");
        UUID friend = incompleteAccount();
        jdbc.sql("insert into friendships(user_id,friend_id) values (:owner,:friend),(:friend,:owner)")
                .param("owner", owner).param("friend", friend).update();

        http.perform(delete("/v1/friends/{id}", friend).with(as(owner)))
                .andExpect(status().isNoContent());
        assertThat(jdbc.sql("select count(*) from friendships where (user_id=:owner and friend_id=:friend) or (user_id=:friend and friend_id=:owner)")
                .param("owner", owner).param("friend", friend).query(Long.class).single()).isZero();
    }

    @Test
    void aLegacyUsernameOutsideTheApiContractCanBeRepaired() throws Exception {
        UUID owner = account("legacy_directory_owner");
        UUID friend = account("x".repeat(32));
        jdbc.sql("insert into friendships(user_id,friend_id) values (:owner,:friend),(:friend,:owner)")
                .param("owner", owner).param("friend", friend).update();
        http.perform(get("/v1/me").with(as(friend))).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("PROFILE_REQUIRED"));
        http.perform(get("/v1/friends/page").with(as(owner))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items", hasSize(0)));
        String selection = json.writeValueAsString(java.util.Map.of("friendIds", java.util.List.of(friend),
                "groupIds", java.util.List.of()));
        http.perform(post("/v1/rounds/audience").with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content(selection)).andExpect(status().isOk()).andExpect(jsonPath("$.newCount").value(0));
        setup(friend, "repaired_username");
        http.perform(get("/v1/friends/page").with(as(owner))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].username").value("repaired_username"));
        http.perform(post("/v1/rounds/audience").with(as(owner)).contentType(MediaType.APPLICATION_JSON)
                .content(selection)).andExpect(status().isOk())
                .andExpect(jsonPath("$.recipients[0].username").value("repaired_username"));
    }

    private UUID account(String username) {
        UUID id = UUID.randomUUID();
        jdbc.sql("""
                insert into accounts(id,auth_subject,username,display_name,accepted_terms_version,accepted_terms_at)
                values (:id,:subject,:username,:name,1,now())
                """)
                .param("id", id).param("subject", id.toString()).param("username", username)
                .param("name", username).update();
        return id;
    }

    private UUID incompleteAccount() {
        UUID id = UUID.randomUUID();
        jdbc.sql("insert into accounts(id,auth_subject,display_name) values (:id,:subject,'')")
                .param("id", id).param("subject", id.toString()).update();
        return id;
    }

    private void setup(UUID id, String username) throws Exception {
        http.perform(put("/v1/me/terms").with(as(id)).contentType(MediaType.APPLICATION_JSON)
                .content("{\"version\":1}"))
                .andExpect(status().isNoContent());
        http.perform(patch("/v1/me").with(as(id)).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(java.util.Map.of("username", username, "displayName", username))))
                .andExpect(status().isOk());
    }

    private static String hash(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception failure) {
            throw new AssertionError(failure);
        }
    }

    private static RequestPostProcessor as(UUID id) {
        return jwt().jwt(token -> token.subject(id.toString()).claim("sid", id.toString())
                .claim("email", id + "@example.test"));
    }
}
