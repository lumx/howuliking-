package app.howuliking.media;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;

import app.howuliking.ApiFailure;
import org.springframework.http.HttpStatus;
import org.springframework.web.multipart.MultipartFile;

final class PreparedJpeg {
    private static final int MIN_EDGE = 80;

    private PreparedJpeg() {}

    static byte[] read(MultipartFile file, int maxEdge, int maxKiB, boolean square) {
        byte[] bytes = bytes(file, maxKiB);
        try {
            validateMarkers(bytes);
            try (var image = new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))) {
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
                    reader.read(0);
                } finally {
                    reader.dispose();
                }
            }
            return bytes;
        } catch (IOException failure) {
            throw invalid();
        }
    }

    static byte[] bytes(MultipartFile file, int maxKiB) {
        if (file.getSize() > maxKiB * 1024L) {
            throw new ApiFailure(HttpStatus.CONTENT_TOO_LARGE, "IMAGE_TOO_LARGE", "Choose a smaller photo.");
        }
        try {
            return file.getBytes();
        } catch (IOException failure) {
            throw invalid();
        }
    }

    // Check segments even between progressive scans, where metadata can also appear.
    private static void validateMarkers(byte[] bytes) {
        if (bytes.length < 4 || bytes[0] != (byte) 0xff || u8(bytes, 1) != 0xd8) {
            throw invalid();
        }
        int position = 2;
        boolean inScan = false;
        while (position < bytes.length) {
            if (inScan) {
                while (position < bytes.length && u8(bytes, position) != 0xff) position++;
            }
            if (position >= bytes.length || u8(bytes, position++) != 0xff) throw invalid();
            while (position < bytes.length && u8(bytes, position) == 0xff) position++;
            if (position == bytes.length) throw invalid();
            int marker = u8(bytes, position++);
            if (inScan && (marker == 0 || (marker >= 0xd0 && marker <= 0xd7))) continue;
            if (marker == 0xd9 && position == bytes.length) return;
            if (marker == 0 || marker == 0xd8 || marker == 0xd9 || position + 2 > bytes.length) throw invalid();
            int length = (u8(bytes, position) << 8) | u8(bytes, position + 1);
            int end = position + length;
            if (length < 2 || end > bytes.length) throw invalid();
            if ((marker >= 0xe0 && marker <= 0xef) || marker == 0xfe) {
                if (!isColorSegment(bytes, marker, position + 2, end)) throw invalid();
            }
            inScan = marker == 0xda;
            position = end;
        }
        throw invalid();
    }

    private static boolean isColorSegment(byte[] bytes, int marker, int start, int end) {
        int length = end - start;
        return switch (marker) {
            case 0xe0 -> length == 14 && hasPrefix(bytes, start, end, "JFIF\0")
                    && bytes[end - 2] == 0 && bytes[end - 1] == 0;
            case 0xe2 -> length > 14 && hasPrefix(bytes, start, end, "ICC_PROFILE\0");
            case 0xee -> length == 12 && hasPrefix(bytes, start, end, "Adobe");
            default -> false;
        };
    }

    private static boolean hasPrefix(byte[] bytes, int start, int end, String value) {
        byte[] prefix = value.getBytes(StandardCharsets.US_ASCII);
        return end - start >= prefix.length
                && Arrays.equals(bytes, start, start + prefix.length, prefix, 0, prefix.length);
    }

    private static int u8(byte[] bytes, int offset) {
        return Byte.toUnsignedInt(bytes[offset]);
    }

    static ApiFailure invalid() {
        return new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_PHOTO", "Choose a different photo.");
    }
}
