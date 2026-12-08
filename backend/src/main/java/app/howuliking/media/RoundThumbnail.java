package app.howuliking.media;

import java.awt.Rectangle;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.stream.MemoryCacheImageOutputStream;

import app.howuliking.generated.model.MediaThumbnailCrop;

final class RoundThumbnail {
    private static final int EDGE = 160;
    private static final double BOUNDS_EPSILON = 1e-12;
    private static final float[] JPEG_QUALITIES = {0.82f, 0.72f, 0.64f};

    private RoundThumbnail() {}

    static void validateBounds(MediaThumbnailCrop crop) {
        if (!fraction(crop.getX()) || !fraction(crop.getY()) || !fraction(crop.getWidth()) || !fraction(crop.getHeight())
                || crop.getWidth() == 0 || crop.getHeight() == 0
                || crop.getX() + crop.getWidth() > 1 + BOUNDS_EPSILON
                || crop.getY() + crop.getHeight() > 1 + BOUNDS_EPSILON) {
            throw PreparedJpeg.invalid();
        }
    }

    private static boolean fraction(Double value) {
        return value != null && value >= 0 && value <= 1;
    }

    private static Rectangle bounds(int width, int height, MediaThumbnailCrop crop) {
        if (crop == null) {
            int edge = Math.min(width, height);
            return new Rectangle((width - edge) / 2, (height - edge) / 2, edge, edge);
        }
        validateBounds(crop);
        double cropWidth = crop.getWidth() * width;
        double cropHeight = crop.getHeight() * height;
        if (Math.abs(cropWidth - cropHeight) > 1 + BOUNDS_EPSILON) throw PreparedJpeg.invalid();
        int edge = (int) Math.round(Math.min(cropWidth, cropHeight));
        if (edge < 1) throw PreparedJpeg.invalid();
        int x = Math.min(width - edge, (int) Math.round(crop.getX() * width));
        int y = Math.min(height - edge, (int) Math.round(crop.getY() * height));
        return new Rectangle(x, y, edge, edge);
    }

    static void write(BufferedImage detail, MediaThumbnailCrop crop, Path destination) {
        var area = bounds(detail.getWidth(), detail.getHeight(), crop);
        var thumbnail = new BufferedImage(EDGE, EDGE, BufferedImage.TYPE_INT_RGB);
        var graphics = thumbnail.createGraphics();
        try {
            graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            graphics.drawImage(detail.getSubimage(area.x, area.y, area.width, area.height), 0, 0, EDGE, EDGE, null);
        } finally {
            graphics.dispose();
        }
        try {
            for (float quality : JPEG_QUALITIES) {
                writeJpeg(thumbnail, destination, quality);
                if (Files.size(destination) <= PreparedJpeg.ROUND_THUMBNAIL.maxBytes()) return;
            }
        } catch (IOException failure) {
            throw new IllegalStateException("Unable to write the round thumbnail", failure);
        }
        throw new IllegalStateException("Generated round thumbnail exceeds its byte limit");
    }

    private static void writeJpeg(BufferedImage image, Path destination, float quality) throws IOException {
        var writer = ImageIO.getImageWritersByFormatName("JPEG").next();
        try (var output = new MemoryCacheImageOutputStream(Files.newOutputStream(destination))) {
            writer.setOutput(output);
            var options = writer.getDefaultWriteParam();
            options.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
            options.setCompressionQuality(quality);
            writer.write(null, new IIOImage(image, null, null), options);
        } finally {
            writer.dispose();
        }
    }
}
