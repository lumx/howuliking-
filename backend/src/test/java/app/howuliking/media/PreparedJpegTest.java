package app.howuliking.media;

import java.awt.image.BufferedImage;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;

import app.howuliking.ApiFailure;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.junit.jupiter.api.io.TempDir;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PreparedJpegTest {
    @TempDir Path temporary;

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void validatesBaselineAndProgressiveJpegsAndRejectsDamagedFinalScan(boolean progressive) throws Exception {
        var pixels = new BufferedImage(720, 480, BufferedImage.TYPE_INT_RGB);
        for (int y = 0; y < pixels.getHeight(); y++) {
            for (int x = 0; x < pixels.getWidth(); x++) pixels.setRGB(x, y, (x * 673 + y * 97) & 0xffffff);
        }
        Path file = temporary.resolve("detail.jpg");
        var writer = ImageIO.getImageWritersByFormatName("jpeg").next();
        try (var output = ImageIO.createImageOutputStream(file.toFile())) {
            writer.setOutput(output);
            var options = writer.getDefaultWriteParam();
            options.setProgressiveMode(progressive ? ImageWriteParam.MODE_DEFAULT : ImageWriteParam.MODE_DISABLED);
            writer.write(null, new IIOImage(pixels, null, null), options);
        } finally {
            writer.dispose();
        }
        PreparedJpeg.ROUND_DETAIL.validate(file);

        // Keep the EOI marker and remove bytes from the final entropy-coded scan.
        byte[] original = Files.readAllBytes(file);
        byte[] truncated = Arrays.copyOf(original, original.length - 200);
        truncated[truncated.length - 2] = (byte) 0xff;
        truncated[truncated.length - 1] = (byte) 0xd9;
        Files.write(file, truncated);
        assertThatThrownBy(() -> PreparedJpeg.ROUND_DETAIL.validate(file))
                .isInstanceOfSatisfying(ApiFailure.class, e -> assertThat(e.code()).isEqualTo("INVALID_PHOTO"));
    }
}
