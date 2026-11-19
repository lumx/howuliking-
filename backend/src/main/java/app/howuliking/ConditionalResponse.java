package app.howuliking;

import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;
import org.springframework.util.DigestUtils;
import tools.jackson.databind.ObjectMapper;

@Component
public class ConditionalResponse {
    private final ObjectMapper json;

    ConditionalResponse(ObjectMapper json) {
        this.json = json;
    }

    public <T> ResponseEntity<T> of(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noCache().cachePrivate())
                .eTag(DigestUtils.md5DigestAsHex(json.writeValueAsBytes(body))).body(body);
    }
}
