-- V40 totals are the starting balances. Only subsequent receipt changes create buckets.
create table template_stat_buckets (
    template_id uuid not null references templates(id) on delete cascade,
    bucket smallint not null check (bucket between 0 and 31),
    ratings integer not null, stars bigint not null, favourites integer not null, uses bigint not null,
    primary key(template_id,bucket)
) with (fillfactor=75);
create index template_pending_uses on template_stat_buckets(template_id) where uses<>0;

create or replace function adjust_template_counts() returns trigger language plpgsql as $$
declare
    target uuid := coalesce(new.template_id,old.template_id);
    delta integer := case tg_op when 'INSERT' then 1 when 'DELETE' then -1 else 0 end;
    actor uuid;
    ratings integer := 0;
    stars bigint := 0;
    favourites integer := 0;
    uses bigint := 0;
begin
    case tg_table_name
    when 'template_questions' then
        update templates set question_count=question_count+delta where id=target;
        return null;
    when 'template_ratings' then
        actor := coalesce(new.account_id,old.account_id);
        ratings := delta;
        stars := coalesce(new.stars,0)-coalesce(old.stars,0);
    when 'template_favourites' then
        actor := coalesce(new.account_id,old.account_id);
        favourites := delta;
    when 'template_use_contributions' then
        actor := coalesce(new.audience_id,old.audience_id);
        uses := coalesce(new.uses,0)-coalesce(old.uses,0);
    end case;
    -- A cascade deleting the edition needs no new bucket.
    insert into template_stat_buckets as b(template_id,bucket,ratings,stars,favourites,uses)
        select t.id,get_byte(uuid_send(actor),15) & 31,ratings,stars,favourites,uses
        from templates t where t.id=target
    on conflict (template_id,bucket) do update set ratings=b.ratings+excluded.ratings,
        stars=b.stars+excluded.stars,favourites=b.favourites+excluded.favourites,uses=b.uses+excluded.uses;
    return null;
end $$;

create view template_stat_deltas as
select template_id,sum(ratings)::bigint as ratings,sum(stars)::bigint as stars,
       sum(favourites)::bigint as favourites,sum(uses)::bigint as uses
from template_stat_buckets group by template_id;

-- Read and move the same balances atomically. Claim parents in cleanup order.
-- A busy edition stays in the live reads and can be compacted on a later pass.
create function compact_template_stats() returns integer language plpgsql as $$
declare
    moved integer;
begin
    with claimed as materialized (
        select t.id from (select distinct template_id from template_stat_buckets order by template_id) b
        cross join lateral (select id from templates where id=b.template_id for no key update skip locked) t
        limit 256
    ), drained as (
        delete from template_stat_buckets b using claimed c where b.template_id=c.id returning b.*
    ), totals as (
        select template_id,sum(ratings) as ratings,sum(stars) as stars,
               sum(favourites) as favourites,sum(uses) as uses from drained group by template_id
    )
    update templates t set rating_count=t.rating_count+d.ratings,star_sum=t.star_sum+d.stars,
        favourite_count=t.favourite_count+d.favourites,use_count=t.use_count+d.uses
    from totals d where t.id=d.template_id;
    get diagnostics moved = row_count;
    return moved;
end $$;

drop materialized view template_rankings;
create materialized view template_rankings as
with rated as (
    select t.id,t.star_sum+coalesce(d.stars,0) as star_sum,t.rating_count+coalesce(d.ratings,0) as rating_count
    from templates t join accounts a on a.id=t.owner_id left join template_stat_deltas d on d.template_id=t.id
    where t.listed and t.rating_count+coalesce(d.ratings,0)>0 and a.deleted_at is null and a.suspended_at is null
), prior as (select sum(star_sum)/nullif(sum(rating_count),0) as mean from rated)
select id,round((star_sum+5*mean)/(rating_count+5),8) as score from rated cross join prior;
create unique index template_ranking_id on template_rankings(id);
create index template_rank_order on template_rankings(score desc,id desc);
