package app.howuliking.rounds;

import java.math.BigDecimal;
import java.time.DateTimeException;
import java.time.OffsetDateTime;
import java.time.YearMonth;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;

import app.howuliking.ApiFailure;
import app.howuliking.DirectoryPage;
import app.howuliking.PageAnchor;
import app.howuliking.PageSizes;
import app.howuliking.generated.model.RoundCard;
import app.howuliking.generated.model.RoundPage;
import app.howuliking.generated.model.RoundSort;
import app.howuliking.generated.model.RoundStatusFilter;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

@Service
class RoundDirectory {
    private final JdbcClient jdbc;

    RoundDirectory(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    RoundPage list(UUID owner, RoundSort sort, boolean includeHidden, RoundStatusFilter status, String month, Integer year,
            String timeZone, String cursor, String q) {
        RoundSort sortOrder = sort == null ? RoundSort.DATE : sort;
        Position position;
        DateRange dates;
        try {
            position = Position.parse(cursor, sortOrder);
            dates = DateRange.of(month, year, timeZone);
        } catch (DateTimeException | IllegalArgumentException invalid) {
            throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_ROUND_FILTER", "Choose a valid month and date range.");
        }
        var anchor = position.anchor();
        String order = switch (sortOrder) {
            case COMPLETION -> "coalesce(s.voted_count::numeric / nullif(s.invited_count, 0), -1)";
            case AVERAGE -> "coalesce(round(s.score_total::numeric / nullif(s.score_count, 0), 1), -1)";
            case DATE -> "0::numeric";
        };
        // Keep the date cursor directly comparable to the owner/created_at/id index.
        String boundary = anchor == null ? "" : sortOrder == RoundSort.DATE
                ? "and (created_at, id) < (:time, :id)"
                : "and (sort_rank, created_at, id) < (:rank, :time, :id)";
        var query = jdbc.sql("""
                with filtered as (
                select r.id, r.title, r.asset_id, r.hidden, r.created_at, r.closes_at,
                    r.status = 'OPEN' and r.closes_at > now() as open,
                    s.invited_count, s.voted_count, round(s.score_total::numeric / nullif(s.score_count, 0), 1)::float8 average,
                    %s as sort_rank
                from rounds r join round_summaries s on s.round_id = r.id
                where r.owner_id = :owner and r.status <> 'DELETED'
                    and not exists (select from moderation_holds h where h.surface='ROUND' and h.target_id=r.id)
                    and not exists (select from moderation_holds h where h.surface='PHOTO' and h.target_id=r.asset_id)
                    and (:q = '' or strpos(lower(r.title),lower(:q)) > 0)
                    and (:includeHidden or not r.hidden)
                    and (cast(:start as timestamptz) is null or r.created_at >= :start and r.created_at < :end)
                )
                select * from filtered
                where (:allStates or open = :open)
                    %s
                order by %s created_at desc, id desc limit :limit offset :offset
                """.formatted(order, boundary, sortOrder == RoundSort.DATE ? "" : "sort_rank desc,"))
                .param("q", DirectoryPage.search(q)).param("owner", owner).param("includeHidden", includeHidden)
                .param("allStates", status == RoundStatusFilter.ALL).param("open", status == RoundStatusFilter.OPEN)
                .param("start", dates.start()).param("end", dates.end())
                .param("limit", PageSizes.ROUNDS + 1).param("offset", position.legacyOffset());
        if (anchor != null) {
            query.param("time", anchor.time()).param("id", anchor.id());
            if (sortOrder != RoundSort.DATE) query.param("rank", position.rank());
        }
        List<RankedRound> rows = query.query((row, index) -> new RankedRound(new RoundCard(row.getObject("id", UUID.class), row.getString("title"),
                        row.getObject("asset_id", UUID.class),
                        row.getBoolean("open") ? RoundCard.StatusEnum.OPEN : RoundCard.StatusEnum.CLOSED,
                        row.getBoolean("hidden"), row.getObject("created_at", OffsetDateTime.class),
                        row.getObject("closes_at", OffsetDateTime.class), row.getInt("invited_count"),
                        row.getInt("voted_count"), row.getObject("average", Double.class)), row.getBigDecimal("sort_rank"))).list();
        var page = new RoundPage(rows.stream().limit(PageSizes.ROUNDS).map(RankedRound::card).toList());
        if (rows.size() > PageSizes.ROUNDS) {
            var last = rows.get(PageSizes.ROUNDS - 1);
            var next = new PageAnchor(last.card().getOpenedAt(), last.card().getId());
            page.nextCursor(sortOrder.getValue() + "~" + last.rank().toPlainString() + "~" + next.encode());
        }
        return page;
    }

    private record Position(PageAnchor anchor, BigDecimal rank, int legacyOffset) {
        static Position parse(String cursor, RoundSort sort) {
            if (cursor == null) return new Position(null, null, 0);
            if (cursor.matches("[0-9]{1,10}")) return new Position(null, null, Integer.parseInt(cursor));
            var fields = cursor.split("~", 3);
            if (fields.length != 3 || !sort.getValue().equals(fields[0])) {
                throw new IllegalArgumentException("Invalid round cursor");
            }
            var rank = new BigDecimal(fields[1]);
            if (rank.scale() < 0 || rank.scale() > 40 || (sort == RoundSort.DATE && rank.signum() != 0)
                    || rank.abs().compareTo(BigDecimal.valueOf(5)) > 0) {
                throw new IllegalArgumentException("Invalid round rank");
            }
            return new Position(PageAnchor.parse(fields[2]), rank, 0);
        }
    }

    private record DateRange(OffsetDateTime start, OffsetDateTime end) {
        static DateRange of(String month, Integer year, String timeZone) {
            if (month == null && year == null) return new DateRange(null, null);
            var zone = ZoneId.of(timeZone == null ? "UTC" : timeZone);
            var first = month == null ? YearMonth.of(year, 1) : YearMonth.parse(month);
            var after = first.plusMonths(month == null ? 12 : 1);
            return new DateRange(first.atDay(1).atStartOfDay(zone).toOffsetDateTime(),
                    after.atDay(1).atStartOfDay(zone).toOffsetDateTime());
        }
    }

    private record RankedRound(RoundCard card, BigDecimal rank) {}
}
