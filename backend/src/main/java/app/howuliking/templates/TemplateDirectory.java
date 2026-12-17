package app.howuliking.templates;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.*;
import java.util.regex.Pattern;

import app.howuliking.ApiFailure;
import app.howuliking.IdlePoll;
import app.howuliking.WriteReplay;
import app.howuliking.generated.model.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class TemplateDirectory {
    private final IdlePoll compaction = new IdlePoll();
    private static final Pattern SIMPLE_WORD = Pattern.compile("[a-z0-9]+");
    private static final String TITLE_VECTOR = "to_tsvector('simple',template_title_text(t.name))";
    private static final String WORDS = "nullif(template_title_text(:term),'')";
    private static final String TITLE_MATCH = TITLE_VECTOR + " @@ to_tsquery('simple',replace(" + WORDS + ",' ',' & ')||':*')";
    private static final String TITLE_PHRASE = TITLE_VECTOR + " @@ to_tsquery('simple',replace(" + WORDS + ",' ',' <-> ')||':*')";
    private static final String AUTHORS = """
            join accounts a on a.id=t.owner_id and a.deleted_at is null and a.suspended_at is null
            """;
    // Read the viewer once and use the author already joined by AUTHORS. A missing
    // viewer must not match an ordinary author through a null scalar subquery.
    private static final String SAME_GROUP = """
            a.store_review_group is not distinct from (select store_review_group from accounts where id=:viewer)
            and exists(select from accounts where id=:viewer and deleted_at is null and suspended_at is null)
            """;
    private static final String VISIBLE = SAME_GROUP + """
            and not exists(select 1 from blocks b where (b.blocker_id=:viewer and b.blocked_id=t.owner_id)
                or (b.blocked_id=:viewer and b.blocker_id=t.owner_id))
            """;
    private static final String AUTHOR_CTE = "author as materialized (select a.id from accounts a where lower(a.username)=:handle and "
            + SAME_GROUP + """
                and a.deleted_at is null and a.suspended_at is null and not exists(
                    select 1 from blocks b where (b.blocker_id=:viewer and b.blocked_id=a.id)
                        or (b.blocked_id=:viewer and b.blocker_id=a.id)))
            """;
    private static final String STAT_DELTAS = """
            select sum(b.ratings) as ratings,sum(b.stars)::bigint as stars,sum(b.favourites) as favourites
            from template_stat_buckets b where b.template_id=t.id
            """;
    private static final String CARD_DELTAS = " left join lateral (" + STAT_DELTAS + ") d on true ";
    private static final String RATING_COUNT = "(t.rating_count+coalesce(d.ratings,0))";
    private static final String STAR_SUM = "(t.star_sum+coalesce(d.stars,0))";
    // Compare the displayed one-decimal average using exact arithmetic.
    private static final String MIN_RATING_FILTER = " and (select " + RATING_COUNT + ">0 and "
            + STAR_SUM + "*20>=(ceil(:minRating*10)*2-1)*" + RATING_COUNT + " from (" + STAT_DELTAS + ") d)";
    private static final String UNRANKED_RATINGS = """
            join (
                select id from (
                    select id from moderation_visible_templates where listed and rating_count>0
                    union
                    select template_id from template_stat_buckets where ratings>0
                ) candidates
                where not exists(select 1 from template_rankings rank where rank.id=candidates.id)
            ) unranked on unranked.id=t.id
            """;
    private static final String RANKING_PRIOR = "select sum(" + STAR_SUM + ")/nullif(sum(" + RATING_COUNT + "),0) as mean"
            + " from moderation_visible_templates t " + AUTHORS + " left join template_stat_deltas d on d.template_id=t.id"
            + " where t.listed and " + RATING_COUNT + ">0";
    private static final String LIVE_RANK_SCORE = "round((" + STAR_SUM + "+5*(select mean from ranking_prior)"
            + ")/(" + RATING_COUNT + "+5),8)";
    private static final String PORTFOLIO = """
            with editions as materialized (select id,rating_count,star_sum from moderation_visible_templates
                    where listed and owner_id=(select id from author)),
                balances as (select count(*) as editions,coalesce(sum(rating_count),0) as ratings,
                    coalesce(sum(star_sum),0) as stars from editions),
                changes as (select coalesce(sum(b.ratings),0) as ratings,coalesce(sum(b.stars),0) as stars
                    from editions e join template_stat_buckets b on b.template_id=e.id)
            select balances.editions,balances.ratings+changes.ratings as ratings,balances.stars+changes.stars as stars
            from balances cross join changes
            """;
    private static final String CARD_JOINS = AUTHORS + CARD_DELTAS + """
            left join template_interactions mine on mine.account_id=:viewer and mine.template_id=t.id
            """;
    private static final String SUMMARY = """
            t.id,t.name,t.description,t.public_token,t.listed,coalesce(a.username,'') as username,t.question_count,
            """ + RATING_COUNT + " as rating_count," + STAR_SUM + " as star_sum," + """
            t.use_count,t.favourite_count+coalesce(d.favourites,0) as favourite_count,
            t.owner_id=:viewer as owned,
            (select c.id from moderation_visible_templates c where c.owner_id=:viewer and c.source_id=t.id and c.borrowed) private_copy,
            coalesce(mine.favourite,false) favourited, coalesce(mine.saved,false) saved, mine.stars my_rating,
            array(select m.tag_id from template_tag_memberships m where m.template_id=t.id order by slot) tags
            """;
    private final JdbcClient jdbc;
    private final WriteReplay replay;

    private final TemplateAccess access;

    TemplateDirectory(JdbcClient jdbc, WriteReplay replay, TemplateAccess access) {
        this.access = access;
        this.jdbc=jdbc;
        this.replay=replay;
    }

    List<TemplateTag> tags() {
        return jdbc.sql("select id,label,group_name from template_tags where active order by group_name,label")
                .query((r,i)->new TemplateTag(r.getString(1),r.getString(2),r.getString(3))).list();
    }

    TemplateAuthorStats authorStats(UUID viewer, String username) {
        return jdbc.sql("with " + AUTHOR_CTE + " select * from (" + PORTFOLIO + ") portfolio")
                .param("viewer", viewer).param("handle", username.strip().toLowerCase(Locale.ROOT))
                .query((rs, n) -> new TemplateAuthorStats(rs.getInt("editions"), rs.getLong("ratings"), rs.getLong("stars"))).single();
    }

    ListingPage search(UUID viewer, String q, String tags, TemplateSort sort, String author, boolean favourites,
            BigDecimal minRating, String cursor) {
        String term = q == null ? "" : q.strip().toLowerCase(Locale.ROOT);
        String handle = author == null ? "" : author.strip().toLowerCase(Locale.ROOT);
        if (term.startsWith("@")) {
            handle = term.substring(1);
            term = "";
            if (handle.isBlank()) return new ListingPage(List.of());
        }
        List<String> filters = tags == null || tags.isBlank() ? List.of()
                : Arrays.stream(tags.split(",")).distinct().sorted().toList();
        if (filters.size() > 3) throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_TAG", "Choose up to three tags.");
        TemplateSort order = sort == null ? TemplateSort.match : sort;
        if (order == TemplateSort.match && term.isEmpty()) order = TemplateSort.newest;
        String key = switch (order) {
            case rated -> "rank.score";
            case used -> "t.use_count";
            case newest -> "t.first_listed_at";
            case match -> "case when lower(t.name)=:term then 2 when " + TITLE_PHRASE + " then 1 else 0 end";
        };

        var args = new HashMap<String,Object>();
        args.put("viewer", viewer);
        args.put("term", term);
        args.put("handle", handle);
        String scope = minRating == null
                ? replay.fingerprint(viewer, term, filters, order.getValue(), handle, favourites)
                : replay.fingerprint(viewer, term, filters, order.getValue(), handle, favourites, minRating.stripTrailingZeros());
        var boundary = Boundary.decode(cursor, scope, order);
        if (boundary != null) {
            args.put("boundary", boundary.value());
            args.put("lastId", boundary.id());
        }

        String from = " from moderation_visible_templates t " + (handle.isEmpty() ? AUTHORS : "");
        var eligibility = new StringBuilder(" where t.listed and ")
                .append(handle.isEmpty() ? VISIBLE : "t.owner_id=(select id from author)");
        if (order == TemplateSort.rated) eligibility.append(" and exists(select 1 from template_interactions r where r.template_id=t.id and r.stars is not null) ");
        if (favourites) eligibility.append(" and exists(select 1 from template_interactions f where f.account_id=:viewer and f.template_id=t.id and f.favourite)");

        var filter = new StringBuilder();
        for (int i = 0; i < filters.size(); i++) {
            args.put("tag" + i, filters.get(i));
            filter.append(" and exists(select 1 from template_tag_memberships m where m.template_id=t.id and m.tag_id=:tag").append(i).append(")");
        }
        if (minRating != null) {
            args.put("minRating", minRating);
            filter.append(MIN_RATING_FILTER);
        }
        String withoutTitle = filter.toString();
        if (!term.isEmpty()) filter.append(" and ").append(TITLE_MATCH);
        boolean unscoped = handle.isEmpty() && !favourites;
        String page;
        if (order == TemplateSort.rated) {
            boolean probe = unscoped && (!term.isEmpty() || filters.size() > 1);
            String ranked = selectPage(key, from + " join template_rankings rank on rank.id=t.id " + eligibility
                    + (boundary == null ? "" : boundary.predicate(key)), filter.toString(), probe);
            String newlyRated = selectPage(LIVE_RANK_SCORE, from + UNRANKED_RATINGS + CARD_DELTAS + eligibility
                    + (boundary == null ? "" : boundary.predicate(LIVE_RANK_SCORE)), filter.toString(), false);
            page = "select * from (" + ranked + ") ranked union all select * from (" + newlyRated
                    + ") newly_rated order by k desc,id desc limit 21";
        } else if (order == TemplateSort.match && SIMPLE_WORD.matcher(term).matches()) {
            // For one word every non-exact match has rank 1. Give both tiers their own index order.
            String exact = "select t.id,2 as k" + from + eligibility + " and lower(t.name)=:term" + withoutTitle
                    + tierBoundary(boundary, 2) + " order by t.id desc limit 21";
            String remaining = selectPage("1", from + eligibility + tierBoundary(boundary, 1),
                    filter + " and lower(t.name)<>:term", unscoped);
            page = "with exact_hits as materialized (" + exact + ") select * from exact_hits union all "
                    + "select * from (" + remaining + ") prefixes where (select count(*) from exact_hits)<21"
                    + " order by k desc,id desc limit 21";
        } else {
            String after = boundary == null ? "" : boundary.predicate(key);
            boolean probe = unscoped && order != TemplateSort.match && (!term.isEmpty() || filters.size() > 1);
            page = selectPage(key, from + eligibility + after, filter.toString(), probe);
        }

        String cards = "select " + SUMMARY + ",page.k from page join moderation_visible_templates t using(id) " + CARD_JOINS;
        String sql = "with " + (handle.isEmpty() ? "" : AUTHOR_CTE + ",")
                + (order == TemplateSort.rated ? "ranking_prior as materialized (" + RANKING_PRIOR + ")," : "")
                + "page as materialized (" + page + ") ";
        boolean totals = !handle.isEmpty() && cursor == null;
        if (totals) {
            // Preserve the author header even when the current filters produce no cards.
            sql += ", portfolio as (" + PORTFOLIO + ")"
                    + " select cards.*,portfolio.* from portfolio left join (" + cards + ") cards on true order by k desc,id desc";
        } else {
            sql += cards + " order by page.k desc,t.id desc";
        }
        boolean byDate = order == TemplateSort.newest;
        return jdbc.sql(sql).params(args).query(rs -> {
            var result = new ListingPage(new ArrayList<>());
            while (rs.next()) {
                if (totals && result.getAuthorTemplateCount() == null) {
                    result.authorTemplateCount(rs.getInt("editions")).authorRatingCount(rs.getLong("ratings")).authorStarSum(rs.getLong("stars"));
                }
                if (rs.getObject("id") == null) continue;
                if (result.getItems().size() == 20) break;
                var item = listing(rs);
                result.addItemsItem(item);
                if (result.getItems().size() == 20 && !rs.isLast()) {
                    String value = byDate ? rs.getObject("k", java.time.OffsetDateTime.class).toString() : rs.getString("k");
                    result.nextCursor(Base64.getUrlEncoder().withoutPadding().encodeToString(
                            (scope + "|" + value + "|" + item.getId()).getBytes(StandardCharsets.UTF_8)));
                }
            }
            return result;
        });
    }

    private static String selectPage(String key, String from, String filter, boolean probe) {
        String candidates = "select t.id," + key + " as k" + from;
        String ordered = " order by k desc,t.id desc";
        if (!probe) return candidates + filter + ordered + " limit 21";
        // Bound ordered index probes for broad terms. If the sample is insufficient,
        // materialize the complete filtered set so selective terms can use their GIN/tag indexes.
        return "with sample as materialized (" + candidates + ordered + " limit 128),"
                + " quick as materialized (select s.id,s.k from sample s join moderation_visible_templates t on t.id=s.id where true"
                + filter + " order by s.k desc,s.id desc limit 21),"
                + " matches as materialized (" + candidates + filter + " and (select count(*) from quick)<21)"
                + " select * from quick where (select count(*) from quick)=21 union all "
                + "(select * from matches order by k desc,id desc limit 21)";
    }

    private static String tierBoundary(Boundary boundary, int tier) {
        if (boundary == null) return "";
        int lastTier = Integer.parseInt(boundary.value());
        if (tier == lastTier) return " and t.id<:lastId";
        return tier < lastTier ? "" : " and false";
    }

    private record Boundary(String value, UUID id, String cast) {
        String predicate(String key) {
            return " and (" + key + ",t.id)<(cast(:boundary as " + cast + "),:lastId)";
        }

        static Boundary decode(String cursor, String scope, TemplateSort order) {
            if (cursor == null) return null;
            try {
                String[] parts = new String(Base64.getUrlDecoder().decode(cursor), StandardCharsets.UTF_8).split("\\|", 3);
                if (parts.length != 3 || !scope.equals(parts[0])) throw new IllegalArgumentException();
                String cast = switch (order) {
                    case newest -> { java.time.OffsetDateTime.parse(parts[1]); yield "timestamptz"; }
                    case used -> { Long.parseLong(parts[1]); yield "bigint"; }
                    case match -> { Integer.parseInt(parts[1]); yield "integer"; }
                    case rated -> { new BigDecimal(parts[1]); yield "numeric"; }
                };
                return new Boundary(parts[1], UUID.fromString(parts[2]), cast);
            } catch (IllegalArgumentException | java.time.DateTimeException invalid) {
                throw new ApiFailure(HttpStatus.BAD_REQUEST, "INVALID_CURSOR", "Refresh the template list.");
            }
        }
    }

    private Listing listing(ResultSet r) throws SQLException {
        return new Listing(r.getObject("id",UUID.class),UUID.fromString(r.getString("public_token")),r.getString("name"),
                r.getString("username"),r.getInt("question_count"),r.getInt("rating_count"),r.getLong("star_sum"),
                r.getInt("favourite_count"),r.getLong("use_count"),r.getBoolean("favourited"),r.getBoolean("saved"),r.getBoolean("owned"),
                r.getBoolean("listed"),Arrays.asList((String[])r.getArray("tags").getArray()))
                .privateCopyId(r.getObject("private_copy", UUID.class)).description(r.getString("description")).myRating(r.getObject("my_rating",Integer.class));
    }

    @Transactional
    public PublicTemplate detail(UUID viewer,UUID token) {
        String sql = "select " + SUMMARY + """
                ,t.prompts as questions,
                source.name as source_name, source.public_token as source_token
                from moderation_visible_templates t
                """ + CARD_JOINS + """
                left join lateral (
                    select p.name, p.public_token from moderation_visible_templates p
                    join accounts pa on pa.id=p.owner_id and pa.suspended_at is null and pa.deleted_at is null
                    where p.id=t.source_id and p.listed and same_account_group(:viewer, p.owner_id) and not exists(
                        select 1 from blocks b where (b.blocker_id=:viewer and b.blocked_id=p.owner_id)
                        or (b.blocked_id=:viewer and b.blocker_id=p.owner_id))
                ) source on true
                where t.public_token=:token and t.visibility='PUBLIC' and
                """ + VISIBLE;
        return jdbc.sql(sql).param("viewer", viewer).param("token", token.toString()).query((r, i) -> {
            var row = listing(r);
            var result = new PublicTemplate(token, row.getName(), Arrays.asList((String[]) r.getArray("questions").getArray())).listing(row);
            String source = r.getString("source_token");
            if (source != null) result.sourceShareId(UUID.fromString(source)).sourceTitle(r.getString("source_name"));
            return result;
        }).optional().orElseThrow(TemplateService::unavailable);
    }

    @Transactional
    public void patch(UUID viewer, UUID token, boolean saved, Boolean favourite, boolean changeRating, Integer stars) {
        UUID author = access.lockActorAndFindAuthor(viewer, token.toString());
        access.lockSharingPair(viewer, author);
        var t = jdbc.sql("select t.id,t.owner_id,t.listed from moderation_visible_templates t "
                + AUTHORS + " where t.public_token=:token and t.visibility='PUBLIC' and " + VISIBLE + " for share of t")
                .param("viewer",viewer).param("token",token.toString()).query((r,i)->new Target(r.getObject(1,UUID.class),
                        r.getObject(2,UUID.class),r.getBoolean(3))).optional().orElseThrow(TemplateService::unavailable);
        if (!t.listed && (favourite != null || changeRating)) throw TemplateService.unavailable();
        if (changeRating && stars != null) {
            if (t.owner.equals(viewer) || !saved && !jdbc.sql("""
                    select exists(select from template_interactions where account_id=:viewer and template_id=:id and saved)
                    """).param("viewer",viewer).param("id",t.id).query(Boolean.class).single())
                throw new ApiFailure(HttpStatus.FORBIDDEN,"RATING_INELIGIBLE","Save another author’s listed template to rate it.");
            if (stars < 1 || stars > 5) throw invalidStars();
        }
        patchInteraction(viewer, t.id, saved, favourite, changeRating, stars);
    }

    private void write(UUID viewer, UUID id, String sql) {
        jdbc.sql(sql).param("viewer", viewer).param("id", id).update();
    }

    private void patchInteraction(UUID viewer, UUID id, boolean saved, Boolean favourite, boolean changeRating, Integer stars) {
        // Positive writes can race a copy, save or favourite. Preserve every field the caller omitted.
        if (saved || Boolean.TRUE.equals(favourite) || changeRating && stars != null) {
            jdbc.sql("""
                    insert into template_interactions as i(account_id,template_id,saved,favourite,stars)
                    values(:viewer,:id,:saved,coalesce(cast(:favourite as boolean),false),cast(:stars as smallint))
                    on conflict(account_id,template_id) do update set
                        saved=i.saved or excluded.saved,
                        favourite=coalesce(cast(:favourite as boolean),i.favourite),
                        stars=case when :changeRating then excluded.stars else i.stars end
                    where (excluded.saved and not i.saved)
                        or i.favourite <> coalesce(cast(:favourite as boolean),i.favourite)
                        or (:changeRating and i.stars is distinct from excluded.stars)
                    """).param("viewer",viewer).param("id",id).param("saved",saved || changeRating && stars != null)
                    .param("favourite",favourite).param("changeRating",changeRating).param("stars",changeRating ? stars : null).update();
            return;
        }
        // Removing the final favourite-only receipt must not erase a concurrently acquired save.
        if (Boolean.FALSE.equals(favourite)) {
            write(viewer, id, "delete from template_interactions where account_id=:viewer and template_id=:id and not saved");
        }
        jdbc.sql("""
                update template_interactions set favourite=case when :clearFavourite then false else favourite end,
                    stars=case when :changeRating then null else stars end
                where account_id=:viewer and template_id=:id and saved
                    and ((:clearFavourite and favourite) or (:changeRating and stars is not null))
                """).param("viewer",viewer).param("id",id).param("clearFavourite",Boolean.FALSE.equals(favourite))
                .param("changeRating",changeRating).update();
    }

    private static ApiFailure invalidStars() {
        return new ApiFailure(HttpStatus.BAD_REQUEST,"INVALID_STARS","Choose 1–5 stars.");
    }

    private record Target(UUID id,UUID owner,boolean listed) {}

    // Live reads include unmerged deltas. Only the single atomic SQL call needs a transaction.
    @Scheduled(fixedDelay=1_000,initialDelay=5_000)
    public void compactStats() {
        compaction.tick(() -> jdbc.sql("select compact_template_stats()").query(Integer.class).single() > 0);
    }

    @Scheduled(fixedDelay=60_000,initialDelay=30_000)
    @Transactional
    public void refreshRanking() {
        boolean due = jdbc.sql("""
                select singleton from template_ranking_refresh where due_at<=now() for update skip locked
                """).query(Boolean.class).optional().orElse(false);
        if (due) {
            jdbc.sql("refresh materialized view concurrently template_rankings").update();
            jdbc.sql("update template_ranking_refresh set due_at=clock_timestamp()+interval '15 minutes'").update();
        }
    }
}
