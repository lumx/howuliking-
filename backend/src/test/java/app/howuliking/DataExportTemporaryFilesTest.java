package app.howuliking;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.TimeUnit;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class DataExportTemporaryFilesTest {
    @Test
    void reapsAnInterruptedZipAndKeepsRecentAndUnrelatedFiles(@TempDir Path temp) throws Exception {
        Path interrupted = temp.resolve("howuliking-data-export-interrupted.zip");
        String java = Path.of(System.getProperty("java.home"), "bin", "java").toString();
        String classes = Path.of(PartialZip.class.getProtectionDomain().getCodeSource().getLocation().toURI()).toString();
        Process child = new ProcessBuilder(java, "-cp", classes, PartialZip.class.getName(), interrupted.toString()).start();
        try {
            assertThat(child.waitFor(10, TimeUnit.SECONDS)).isTrue();
            assertThat(child.exitValue()).isEqualTo(70);
            assertThat(Files.size(interrupted)).isPositive();
        } finally {
            child.destroyForcibly();
        }

        Instant now = Files.getLastModifiedTime(interrupted).toInstant().plus(Duration.ofMinutes(11));
        Path active = Files.createFile(temp.resolve("howuliking-data-export-active.zip"));
        Files.setLastModifiedTime(active, FileTime.from(now.minusSeconds(30)));
        Path unrelated = Files.createFile(temp.resolve("another-job.zip"));
        Files.setLastModifiedTime(unrelated, FileTime.from(now.minus(Duration.ofHours(1))));
        DataExportJobs.reapTemporaryArchives(temp, now);
        assertThat(interrupted).doesNotExist();
        assertThat(active).exists();
        assertThat(unrelated).exists();
    }

    public static class PartialZip {
        public static void main(String[] args) throws Exception {
            try (var zip = new ZipOutputStream(Files.newOutputStream(Path.of(args[0])))) {
                zip.putNextEntry(new ZipEntry("index.html"));
                zip.write(new byte[] {1, 2, 3});
                Runtime.getRuntime().halt(70);
            }
        }
    }
}
