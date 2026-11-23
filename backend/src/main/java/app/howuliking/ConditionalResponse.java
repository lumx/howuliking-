package app.howuliking;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.ShallowEtagHeaderFilter;

@Component
public class ConditionalResponse extends ShallowEtagHeaderFilter {
    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        if (!"GET".equals(request.getMethod())) return true;
        String path = request.getRequestURI();
        return !(path.equals("/v1/me/rounds") || path.equals("/v1/activity/feed")
                || path.startsWith("/v1/rounds/") && path.endsWith("/results"));
    }

    // MVC serializes the authorized response once. The filter hashes those exact bytes.
    public <T> ResponseEntity<T> of(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noCache().cachePrivate()).body(body);
    }
}
