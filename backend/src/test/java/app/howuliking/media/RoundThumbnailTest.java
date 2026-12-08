package app.howuliking.media;

import java.awt.image.BufferedImage;
import java.nio.file.Path;
import javax.imageio.ImageIO;

import app.howuliking.ApiFailure;
import app.howuliking.generated.model.MediaThumbnailCrop;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class RoundThumbnailTest {
    @TempDir Path work;

    @Test void rejectsUncontainedNonSquareAndSubpixelCrops() {
        var image = new BufferedImage(320, 160, BufferedImage.TYPE_INT_RGB);
        var thumbnail = work.resolve("thumbnail.jpg");
        var invalid = new MediaThumbnailCrop[]{
                new MediaThumbnailCrop(0.75, 0.0, 0.5, 1.0),
                new MediaThumbnailCrop(0.0, 0.0, 0.5, 0.5),
                new MediaThumbnailCrop(0.0, 0.0, 0.0001, 0.0002),
                new MediaThumbnailCrop(Double.NaN, 0.0, 0.5, 1.0)
        };
        for (var crop : invalid) {
            assertThatThrownBy(() -> RoundThumbnail.write(image, crop, thumbnail))
                    .isInstanceOfSatisfying(ApiFailure.class, failure -> assertThat(failure.code()).isEqualTo("INVALID_PHOTO"));
        }
    }

    @Test void acceptsOnePixelOfAspectRoundingAtAnEdge() throws Exception {
        var image = new BufferedImage(321, 160, BufferedImage.TYPE_INT_RGB);
        var thumbnail = work.resolve("thumbnail.jpg");
        RoundThumbnail.write(image, new MediaThumbnailCrop(160.0 / 321, 0.0, 161.0 / 321, 1.0), thumbnail);
        PreparedJpeg.ROUND_THUMBNAIL.validate(thumbnail);
        var decoded = ImageIO.read(thumbnail.toFile());
        assertThat(decoded.getWidth()).isEqualTo(160);
        assertThat(decoded.getHeight()).isEqualTo(160);
    }

    @Test void appliesTheExistingMainDimensionLimitBeforeDecodingForAThumbnail() throws Exception {
        var detail = work.resolve("detail.jpg");
        ImageIO.write(new BufferedImage(1441, 80, BufferedImage.TYPE_INT_RGB), "JPEG", detail.toFile());
        assertThatThrownBy(() -> PreparedJpeg.ROUND_DETAIL.readForThumbnail(detail))
                .isInstanceOfSatisfying(ApiFailure.class, failure -> assertThat(failure.code()).isEqualTo("INVALID_PHOTO"));
    }
}
