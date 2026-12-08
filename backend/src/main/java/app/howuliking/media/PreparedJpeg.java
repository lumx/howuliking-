package app.howuliking.media;

import java.awt.image.BufferedImage;
import java.io.BufferedInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import javax.imageio.ImageIO;
import javax.imageio.stream.FileImageInputStream;
import javax.imageio.stream.ImageInputStream;

import app.howuliking.ApiFailure;
import org.springframework.http.HttpStatus;

enum PreparedJpeg {
    ROUND_DETAIL(600 * 1024, 1440, false),
    ROUND_THUMBNAIL(32 * 1024, 160, true),
    AVATAR(96 * 1024, 256, true);

    private static final int MIN_EDGE = 80;

    private final int maxBytes;
    private final int maxEdge;
    private final boolean square;

    PreparedJpeg(int maxBytes, int maxEdge, boolean square) {
        this.maxBytes = maxBytes;
        this.maxEdge = maxEdge;
        this.square = square;
    }

    static PreparedJpeg detail(boolean round) {
        return round ? ROUND_DETAIL : AVATAR;
    }

    int maxBytes() {
        return maxBytes;
    }

    void validateLength(int length) {
        if (length < 1) throw invalid();
        if (length > maxBytes) {
            throw new ApiFailure(HttpStatus.CONTENT_TOO_LARGE, "IMAGE_TOO_LARGE", "Choose a smaller photo.");
        }
    }

    void validate(Path path) {
        read(path, false);
    }

    BufferedImage readForThumbnail(Path path) {
        return read(path, true);
    }

    private BufferedImage read(Path path, boolean fullRaster) {
        try {
            long size = Files.size(path);
            if (size > Integer.MAX_VALUE) throw invalid();
            validateLength((int) size);
            try (var image = new BufferedInputStream(Files.newInputStream(path))) {
                validateMarkers(image);
            }
            try (var decoded = new FileImageInputStream(path.toFile())) {
                return decode(decoded, fullRaster);
            }
        } catch (IOException failure) {
            throw invalid();
        }
    }

    private BufferedImage decode(ImageInputStream image, boolean fullRaster) throws IOException {
        var reader = ImageIO.getImageReadersByFormatName("JPEG").next();
        try {
            reader.addIIOReadWarningListener((source, warning) -> { throw invalid(); });
            reader.setInput(image, true, true);
            int width = reader.getWidth(0);
            int height = reader.getHeight(0);
            if (width < MIN_EDGE || height < MIN_EDGE || width > maxEdge || height > maxEdge
                    || (square && width != height)) {
                throw invalid();
            }
            // Validate the whole codestream, including its final scanline. Only rendering
            // a server thumbnail needs the full raster after the dimensions are checked.
            var read = reader.getDefaultReadParam();
            if (!fullRaster) read.setSourceSubsampling(width, 1, 0, 0);
            return reader.read(0, read);
        } finally {
            reader.dispose();
        }
    }

    // Check segments even between progressive scans, where metadata can also appear.
    private static void validateMarkers(InputStream bytes) throws IOException {
        if (u8(bytes) != 0xff || u8(bytes) != 0xd8) throw invalid();
        boolean inScan = false;
        while (true) {
            int marker;
            if (inScan) {
                int value;
                do {
                    value = bytes.read();
                    if (value < 0) throw invalid();
                } while (value != 0xff);
                do {
                    marker = bytes.read();
                    if (marker < 0) throw invalid();
                } while (marker == 0xff);
            } else {
                if (u8(bytes) != 0xff) throw invalid();
                do {
                    marker = bytes.read();
                    if (marker < 0) throw invalid();
                } while (marker == 0xff);
            }
            if (inScan && (marker == 0 || (marker >= 0xd0 && marker <= 0xd7))) continue;
            if (marker == 0xd9) {
                if (bytes.read() >= 0) throw invalid();
                return;
            }
            if (marker == 0 || marker == 0xd8) throw invalid();
            int length = (u8(bytes) << 8) | u8(bytes);
            if (length < 2) throw invalid();
            int dataLength = length - 2;
            if ((marker >= 0xe0 && marker <= 0xef) || marker == 0xfe) {
                if (!isColorSegment(bytes, marker, dataLength)) throw invalid();
            } else {
                skipFully(bytes, dataLength);
            }
            inScan = marker == 0xda;
        }
    }

    private static boolean isColorSegment(InputStream bytes, int marker, int length) throws IOException {
        return switch (marker) {
            case 0xe0 -> {
                boolean valid = length == 14 && hasPrefix(bytes, "JFIF\0");
                if (length == 14) {
                    skipFully(bytes, 7);
                    valid &= u8(bytes) == 0 && u8(bytes) == 0;
                } else {
                    skipFully(bytes, length - 5);
                }
                yield valid;
            }
            case 0xe2 -> {
                boolean valid = length > 14 && hasPrefix(bytes, "ICC_PROFILE\0");
                skipFully(bytes, length - Math.min(length, 12));
                yield valid;
            }
            case 0xee -> {
                boolean valid = length == 12 && hasPrefix(bytes, "Adobe");
                skipFully(bytes, length - Math.min(length, 5));
                yield valid;
            }
            default -> {
                skipFully(bytes, length);
                yield false;
            }
        };
    }

    private static boolean hasPrefix(InputStream bytes, String value) throws IOException {
        byte[] prefix = value.getBytes(StandardCharsets.US_ASCII);
        byte[] actual = new byte[prefix.length];
        int offset = 0;
        while (offset < actual.length) {
            int count = bytes.read(actual, offset, actual.length - offset);
            if (count < 0) return false;
            if (count == 0) continue;
            offset += count;
        }
        return Arrays.equals(actual, prefix);
    }

    private static void skipFully(InputStream bytes, long count) throws IOException {
        while (count > 0) {
            long skipped = bytes.skip(Math.min(count, 8192));
            if (skipped == 0) {
                if (bytes.read() < 0) throw invalid();
                skipped = 1;
            }
            count -= skipped;
        }
    }

    private static int u8(InputStream bytes) throws IOException {
        int value = bytes.read();
        if (value < 0) throw invalid();
        return value;
    }

    static ApiFailure invalid() {
        return new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_PHOTO", "Choose a different photo.");
    }
}
