package app.howuliking.media;

import java.util.UUID;

import app.howuliking.CurrentAccount;
import app.howuliking.accounts.AccountService;
import app.howuliking.generated.api.MediaApi;
import app.howuliking.generated.model.MediaAsset;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

@RestController
class MediaController implements MediaApi {
    private final MediaService media;
    private final AccountService accounts;

    MediaController(MediaService media, AccountService accounts) {
        this.media = media;
        this.accounts = accounts;
    }

    @Override
    public ResponseEntity<Resource> getMedia(UUID id) {
        return ResponseEntity.ok().contentType(MediaType.IMAGE_JPEG)
                .cacheControl(CacheControl.noStore().cachePrivate())
                .body(new ByteArrayResource(media.read(CurrentAccount.id(), id)));
    }

    @Override
    public ResponseEntity<MediaAsset> uploadMedia(MultipartFile file, UUID idempotencyKey) {
        UUID owner = accounts.requireTerms(CurrentAccount.id());
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(new MediaAsset(media.upload(owner, file, idempotencyKey)));
    }
}
