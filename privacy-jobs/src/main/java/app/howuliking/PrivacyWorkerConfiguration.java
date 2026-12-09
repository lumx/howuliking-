package app.howuliking;

import app.howuliking.media.PrivacyMedia;
import app.howuliking.media.StagingCleanup;
import app.howuliking.media.StorageClientConfiguration;
import org.springframework.boot.autoconfigure.EnableAutoConfiguration;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.security.autoconfigure.UserDetailsServiceAutoConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.web.SecurityFilterChain;

@Configuration(proxyBeanMethods = false)
@Profile("privacy-worker")
@EnableAutoConfiguration(exclude = UserDetailsServiceAutoConfiguration.class, excludeName = {
        "org.springframework.boot.data.redis.autoconfigure.DataRedisAutoConfiguration",
        "org.springframework.boot.security.oauth2.server.resource.autoconfigure.OAuth2ResourceServerAutoConfiguration"})
@EnableConfigurationProperties(OutboundTimeouts.class)
@EnableScheduling
@Import({DatabaseReadiness.class, MetricsScrapeSecurity.class, PrivacyJobs.class, PrivacyArchiveJobs.class,
        PrivacyQueueMetrics.class, TracePrivacyConfiguration.class, PrivacyRequests.class, DataExportJobs.class,
        DataExportArchive.class, PrivacyMail.class,
        AccountErasureJobs.class, AccountDatabaseErasure.class, IdentityAdmin.class, PrivacyMedia.class, StagingCleanup.class,
        StorageClientConfiguration.class, BetaTelemetry.class})
class PrivacyWorkerConfiguration {
    @Bean
    SecurityFilterChain workerHealthOnly(HttpSecurity http) throws Exception {
        return http.authorizeHttpRequests(requests -> requests.requestMatchers("/actuator/health/**").permitAll()
                .anyRequest().denyAll()).build();
    }
}
