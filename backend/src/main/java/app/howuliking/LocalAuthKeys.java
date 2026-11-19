package app.howuliking;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.text.ParseException;
import java.util.Map;

import com.nimbusds.jose.jwk.JWKSet;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@Profile("local")
@RestController
class LocalAuthKeys {
    private final String publicKeyFile;

    LocalAuthKeys(@Value("${RATING_LOCAL_AUTH_JWKS_FILE:}") String publicKeyFile) {
        this.publicKeyFile = publicKeyFile;
    }

    @GetMapping("/.well-known/local-auth-jwks.json")
    Map<String, Object> keys() {
        if (publicKeyFile.isBlank()) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        try {
            return JWKSet.parse(Files.readString(Path.of(publicKeyFile))).toPublicJWKSet().toJSONObject();
        } catch (IOException | ParseException invalidKeyFile) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Local signing keys unavailable");
        }
    }
}
