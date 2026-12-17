package app.howuliking;

import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

final class ReviewPhoto {
    private ReviewPhoto() {}

    static ResponseEntity<Resource> response(byte[] bytes) {
        return ResponseEntity.ok().contentType(MediaType.IMAGE_JPEG).cacheControl(CacheControl.noStore())
                .body(new ByteArrayResource(bytes));
    }
}
