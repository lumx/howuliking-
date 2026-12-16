package app.howuliking.media;

import java.util.UUID;

import app.howuliking.CurrentAccount;
import app.howuliking.generated.api.MediaApi;
import app.howuliking.generated.model.MediaUploadInput;
import app.howuliking.generated.model.MediaUploadStatus;
import app.howuliking.generated.model.MediaVariant;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
class MediaController implements MediaApi {
    private final MediaService media;
    private final MediaUploads uploads;

    MediaController(MediaService media, MediaUploads uploads) {
        this.media = media;
        this.uploads = uploads;
    }

    @Override
    public ResponseEntity<Resource> getMedia(UUID id, MediaVariant variant, UUID xTemplateShare) {
        return ResponseEntity.ok().contentType(MediaType.IMAGE_JPEG)
                .cacheControl(CacheControl.noStore().cachePrivate())
                .body(new ByteArrayResource(media.read(CurrentAccount.id(), id, variant == MediaVariant.THUMBNAIL, xTemplateShare)));
    }

    @Override
    public ResponseEntity<MediaUploadStatus> reserveMediaUpload(UUID idempotencyKey, MediaUploadInput input) {
        return ResponseEntity.accepted().cacheControl(CacheControl.noStore())
                .body(uploads.reserve(CurrentAccount.id(), idempotencyKey, input));
    }

    @Override
    public ResponseEntity<MediaUploadStatus> getMediaUpload(UUID id) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(uploads.get(CurrentAccount.id(), id));
    }

    @Override
    public ResponseEntity<Void> cancelMediaUpload(UUID id) {
        uploads.cancel(CurrentAccount.id(), id);
        return ResponseEntity.noContent().build();
    }
}
