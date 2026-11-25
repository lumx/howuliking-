package app.howuliking.templates;

import java.nio.charset.StandardCharsets;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.*;
import java.util.regex.Pattern;

import app.howuliking.ApiFailure;
import app.howuliking.WriteReplay;
import app.howuliking.generated.model.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class TemplateDirectory {
    private static final Pattern WORD = Pattern.compile("[\\p{L}\\p{N}]+");
    private static final String AUTHORS = """
            join accounts a on a.id=t.owner_id and a.deleted_at is null and a.suspended_at is null
            """;
    private static final String VISIBLE = """
            not exists(select 1 from blocks b where (b.blocker_id=:viewer and b.blocked_id=t.owner_id)
                or (b.blocked_id=:viewer and b.blocker_id=t.owner_id))
            """;
    private static final String SUMMARY = """
            t.id,t.name,t.description,t.public_token,t.listed,coalesce(a.username,'') as username,t.question_count,t.rating_count,t.star_sum,t.use_count,t.favourite_count,
            t.owner_id=:viewer as owned,
            (select c.id from templates c where c.owner_id=:viewer and c.source_id=t.id and c.borrowed) private_copy,
            exists(select 1 from template_favourites f where f.template_id=t.id and f.account_id=:viewer) favourited,
            exists(select 1 from template_saves s where s.template_id=t.id and s.account_id=:viewer) saved,
            (select r.stars from template_ratings r where r.template_id=t.id and r.account_id=:viewer) my_rating,
            array(select m.tag_id from template_tag_memberships m where m.template_id=t.id order by slot) tags
            """;
    private final JdbcClient jdbc;
    private final WriteReplay replay;

    TemplateDirectory(JdbcClient jdbc, WriteReplay replay) {
        this.jdbc=jdbc;
        this.replay=replay;
    }

    List<TemplateTag> tags() {
        return jdbc.sql("select id,label,group_name from template_tags where active order by group_name,label")
                .query((r,i)->new TemplateTag(r.getString(1),r.getString(2),r.getString(3))).list();
    }

    ListingPage search(UUID viewer,String q,String tags,String sort,String author,boolean favourites,String cursor) {
        String term = q==null ? "" : q.strip().toLowerCase(Locale.ROOT);
        String handle = author==null ? "" : author.strip().toLowerCase(Locale.ROOT);
        if (term.startsWith("@")) {
            handle=term.substring(1);
            term="";
            if (handle.isBlank()) return new ListingPage(List.of());
        }
        List<String> words=WORD.matcher(term).results().map(m->m.group()).toList();
        List<String> filters=tags==null || tags.isBlank() ? List.of() : Arrays.stream(tags.split(",")).distinct().sorted().toList();
        if (filters.size()>3) throw new ApiFailure(HttpStatus.BAD_REQUEST,"INVALID_TAG","Choose up to three tags.");
        String order=sort==null ? (words.isEmpty() ? "newest" : "match") : sort;
        if (order.equals("match") && words.isEmpty()) order="newest";
        var args=new HashMap<String,Object>();
        args.put("viewer",viewer);
        var from=new StringBuilder(" from templates t ").append(AUTHORS);
        if (order.equals("rated")) from.append(" join template_rankings rank on rank.id=t.id ");
        from.append(" where t.listed and ").append(VISIBLE);
        if (!handle.isEmpty()) {
            args.put("handle",handle);
            from.append(" and lower(a.username)=:handle ");
        }
        if (favourites) from.append(" and exists(select 1 from template_favourites f where f.account_id=:viewer and f.template_id=t.id) ");
        var tagFilter = new StringBuilder();
        for (int i=0;i<filters.size();i++) {
            String param="tag"+i;
            args.put(param,filters.get(i));
            tagFilter.append(" and exists(select 1 from template_tag_memberships m where m.template_id=t.id and m.tag_id=:").append(param).append(") ");
        }
        if (!term.isEmpty()) {
            if (words.isEmpty()) return new ListingPage(List.of());
            args.put("query",String.join(" & ",words)+":*");
            args.put("exact",term);
            args.put("phrase",String.join(" <-> ",words)+":*");
            from.append(" and to_tsvector('simple',t.name) @@ to_tsquery('simple',:query) ");
        }
        String key=switch(order) {
            case "rated" -> "rank.score";
            case "used" -> "t.use_count";
            case "newest" -> "t.first_listed_at";
            case "match" -> "case when lower(t.name)=:exact then 2 when to_tsvector('simple',t.name) @@ to_tsquery('simple',:phrase) then 1 else 0 end";
            default -> throw new ApiFailure(HttpStatus.BAD_REQUEST,"INVALID_SORT","Choose a directory sort.");
        };
        if (order.equals("rated")) from.append(" and t.rating_count>0 ");
        String scope=replay.fingerprint(viewer,term,filters,order,handle,favourites);
        if (cursor!=null) {
            try {
                String[] parts=new String(Base64.getUrlDecoder().decode(cursor),StandardCharsets.UTF_8).split("\\|",3);
                if (parts.length!=3 || !scope.equals(parts[0])) throw new IllegalArgumentException();
                String cast;
                if (order.equals("newest")) {
                    java.time.OffsetDateTime.parse(parts[1]);
                    cast="timestamptz";
                } else {
                    var boundary = new java.math.BigDecimal(parts[1]);
                    if (order.equals("used")) boundary.longValueExact();
                    if (order.equals("match")) boundary.intValueExact();
                    cast = switch (order) {
                        case "used" -> "bigint";
                        case "match" -> "integer";
                        default -> "numeric";
                    };
                }
                args.put("boundary",parts[1]);
                args.put("lastId",UUID.fromString(parts[2]));
                from.append(" and (").append(key).append(",t.id)<(cast(:boundary as ").append(cast).append("),:lastId) ");
            } catch (RuntimeException invalid) {
                throw new ApiFailure(HttpStatus.BAD_REQUEST,"INVALID_CURSOR","Refresh the template list.");
            }
        }
        String orderedCandidates = "select t.id," + key + " as k " + from;
        String candidates = orderedCandidates + tagFilter;
        String page;
        if (filters.size() > 1 && words.isEmpty() && handle.isEmpty() && !favourites) {
            // Common tag pairs fill a page quickly. Mutually exclusive tags can otherwise
            // probe memberships for every listed template before returning an empty page.
            page = "with sample as materialized (" + orderedCandidates + " order by k desc,t.id desc limit 128)," +
                    " quick as materialized (select t.* from sample t where true " + tagFilter +
                    " order by k desc,id desc limit 21)," +
                    " candidates as materialized (" + candidates + " and (select count(*) from quick)<21)," +
                    " page as materialized (select * from quick where (select count(*) from quick)=21 union all " +
                    "(select * from candidates order by k desc,id desc limit 21))";
        } else if (!words.isEmpty() && !order.equals("match")) {
            page = "with candidates as materialized (" + candidates + "), page as materialized " +
                    "(select id,k from candidates order by k desc,id desc limit 21)";
        } else {
            page = "with page as materialized (" + candidates + " order by k desc,t.id desc limit 21)";
        }
        String sql = page + " select " + SUMMARY + ",page.k from page join templates t using(id) " +
                AUTHORS + " order by page.k desc,t.id desc";
        boolean byDate=order.equals("newest");
        record Row(Listing listing,String key) {}
        var rows=jdbc.sql(sql).params(args).query((r,i)->new Row(listing(r),byDate
                ? r.getObject("k",java.time.OffsetDateTime.class).toString() : r.getString("k"))).list();
        var result=new ListingPage(rows.stream().limit(20).map(Row::listing).toList());
        if (rows.size()>20) {
            var last=rows.get(19);
            result.nextCursor(Base64.getUrlEncoder().withoutPadding().encodeToString(
                    (scope+"|"+last.key()+"|"+last.listing().getId()).getBytes(StandardCharsets.UTF_8)));
        }
        if (!handle.isEmpty()) jdbc.sql("select count(*),coalesce(sum(t.rating_count),0),coalesce(sum(t.star_sum),0) from templates t "
                +AUTHORS+" where t.listed and lower(a.username)=:handle and "+VISIBLE)
                .param("viewer",viewer).param("handle",handle).query((r,i)->result.authorTemplateCount(r.getInt(1))
                        .authorRatingCount(r.getLong(2)).authorStarSum(r.getLong(3))).single();
        return result;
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
                ,array(select q.prompt from template_questions q where q.template_id=t.id order by q.position) as questions,
                source.name as source_name, source.public_token as source_token
                from templates t
                """ + AUTHORS + """
                left join lateral (
                    select p.name, p.public_token from templates p
                    join accounts pa on pa.id=p.owner_id and pa.suspended_at is null and pa.deleted_at is null
                    where p.id=t.source_id and p.listed and not exists(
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

    enum Action { SAVE, FAVOURITE, UNFAVOURITE, RATE, UNRATE }

    @Transactional
    public void interact(UUID viewer,UUID token,Action action,Integer stars) {
        var t=jdbc.sql("select t.id,t.owner_id,t.listed from templates t "+AUTHORS+
                " where t.public_token=:token and t.visibility='PUBLIC' and "+VISIBLE+" for update of t")
                .param("viewer",viewer).param("token",token.toString()).query((r,i)->new Target(r.getObject(1,UUID.class),
                        r.getObject(2,UUID.class),r.getBoolean(3))).optional().orElseThrow(TemplateService::unavailable);
        if (action!=Action.SAVE && !t.listed) throw TemplateService.unavailable();
        String sql=switch(action) {
            case SAVE -> "insert into template_saves(account_id,template_id) values(:viewer,:id) on conflict do nothing";
            case FAVOURITE -> "insert into template_favourites(account_id,template_id) values(:viewer,:id) on conflict do nothing";
            case UNFAVOURITE -> "delete from template_favourites where account_id=:viewer and template_id=:id";
            case UNRATE -> "delete from template_ratings where account_id=:viewer and template_id=:id";
            case RATE -> {
                if (t.owner.equals(viewer) || !jdbc.sql("select exists(select 1 from template_saves where account_id=:viewer and template_id=:id)")
                        .param("viewer",viewer).param("id",t.id).query(Boolean.class).single())
                    throw new ApiFailure(HttpStatus.FORBIDDEN,"RATING_INELIGIBLE","Save another author’s listed template to rate it.");
                if (stars==null || stars<1 || stars>5) throw new ApiFailure(HttpStatus.BAD_REQUEST,"INVALID_STARS","Choose 1–5 stars.");
                yield "insert into template_ratings(account_id,template_id,stars) values(:viewer,:id,:stars) on conflict(account_id,template_id) do update set stars=excluded.stars";
            }
        };
        var write=jdbc.sql(sql).param("viewer",viewer).param("id",t.id);
        if (action==Action.RATE) write=write.param("stars",stars);
        write.update();
    }

    private record Target(UUID id,UUID owner,boolean listed) {}

    @Scheduled(fixedDelay=900_000,initialDelay=30_000)
    @Transactional
    public void refreshRanking() {
        if (jdbc.sql("select pg_try_advisory_xact_lock(hashtextextended('template_rankings',0))").query(Boolean.class).single())
            jdbc.sql("refresh materialized view concurrently template_rankings").update();
    }
}
