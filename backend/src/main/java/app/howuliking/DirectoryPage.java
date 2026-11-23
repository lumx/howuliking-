package app.howuliking;

import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.time.DateTimeException;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;

/** The source query supplies authorized, searched rows with an id and a page_key. */
public record DirectoryPage<T>(List<T> items, String nextCursor) {
    private record Row<T>(T item, String key, UUID id) {}

    public static <T> DirectoryPage<T> read(JdbcTemplate jdbc, String source, Map<String, ?> parameters,
            String cursor, boolean newestFirst, RowMapper<T> mapper) {
        String key = null;
        UUID id = null;
        if (cursor != null) {
            try {
                int split = cursor.lastIndexOf('.');
                if (split < 0) throw new IllegalArgumentException();
                key = new String(Base64.getUrlDecoder().decode(cursor.substring(0, split)), StandardCharsets.UTF_8);
                if (key.indexOf(0) >= 0) throw new IllegalArgumentException();
                id = UUID.fromString(cursor.substring(split + 1));
                if (newestFirst) OffsetDateTime.parse(key);
            } catch (IllegalArgumentException | DateTimeException invalid) {
                throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_CURSOR", "Refresh this list.");
            }
        }
        String boundary = newestFirst ? "(page_key, id) < (cast(:key as timestamptz), :id)"
                : "(page_key, id) > (:key, :id)";
        String query = "select * from (" + source + ") directory where cast(:key as text) is null or "
                + boundary + " order by " + (newestFirst ? "page_key desc, id desc" : "page_key, id") + " limit :limit";
        var rows = JdbcClient.create(jdbc).sql(query).params(parameters).param("key", key).param("id", id)
                .param("limit", PageSizes.DIRECTORY + 1).query((rs, row) -> new Row<>(mapper.mapRow(rs, row),
                        newestFirst ? rs.getObject("page_key", OffsetDateTime.class).toString() : rs.getString("page_key"),
                        rs.getObject("id", UUID.class))).list();
        String next = null;
        if (rows.size() > PageSizes.DIRECTORY) {
            var last = rows.get(PageSizes.DIRECTORY - 1);
            next = Base64.getUrlEncoder().withoutPadding().encodeToString(last.key().getBytes(StandardCharsets.UTF_8))
                    + "." + last.id();
        }
        return new DirectoryPage<>(rows.stream().limit(PageSizes.DIRECTORY).map(Row::item).toList(), next);
    }

    public static String search(String value) {
        if (value != null && value.indexOf(0) >= 0) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_SEARCH", "Enter a valid search term.");
        }
        return value == null ? "" : value.strip();
    }
}
