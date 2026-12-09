package app.howuliking;

import io.micrometer.common.KeyValues;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.server.observation.DefaultServerRequestObservationConvention;
import org.springframework.http.server.observation.ServerRequestObservationContext;

@Configuration(proxyBeanMethods = false)
class TracePrivacyConfiguration {
    @Bean
    DefaultServerRequestObservationConvention redactedHttpObservation() {
        return new DefaultServerRequestObservationConvention() {
            @Override
            public KeyValues getHighCardinalityKeyValues(ServerRequestObservationContext context) {
                // Raw request paths can contain tokens. Keep route templates, status and method.
                return KeyValues.empty();
            }
        };
    }
}
