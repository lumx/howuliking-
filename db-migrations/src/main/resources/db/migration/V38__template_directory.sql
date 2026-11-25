alter table templates
    add column listed boolean not null default false,
    add column first_listed_at timestamptz,
    add column source_id uuid references templates(id) on delete set null,
    add column borrowed boolean not null default false,
    add column question_count integer not null default 0,
    add column star_sum bigint not null default 0,
    add column rating_count integer not null default 0,
    add column favourite_count integer not null default 0,
    add column use_count bigint not null default 0,
    add constraint listed_template check (not listed or
        (owner_id is not null and public_token is not null and visibility='PUBLIC'
         and first_listed_at is not null and not moderation_removed and not borrowed));
update templates t set question_count=(select count(*) from template_questions q where q.template_id=t.id);

-- Existing unpublish, removal and suspension paths revoke a listing in the same write.
create function revoke_template_listing() returns trigger language plpgsql as $$
begin
    if new.visibility<>'PUBLIC' or new.public_token is null or new.moderation_removed then new.listed=false; end if;
    return new;
end $$;
create trigger revoke_template_listing before update of visibility,public_token,moderation_removed on templates
    for each row execute function revoke_template_listing();

create index template_title_words on templates using gin(to_tsvector('simple',name)) where listed;
create index template_newest on templates(first_listed_at desc,id desc) where listed;
create index template_author_newest on templates(owner_id,first_listed_at desc,id desc) where listed;
create index template_most_used on templates(use_count desc,id desc) where listed;
create index template_source on templates(source_id) where source_id is not null;
create unique index template_online_copy on templates(owner_id,source_id) where borrowed and source_id is not null;

create table template_tags (
    id text primary key, label text not null, group_name text not null, active boolean not null default true
);
insert into template_tags(id,label,group_name) values
    ('karaoke','Karaoke','Activity'),('games','Games','Activity'),('gym','Gym','Activity'),
    ('cooking','Cooking','Activity'),('food','Food','Activity'),('brunch','Brunch','Activity'),
    ('friends','Friends','Company'),('family','Family','Company'),('couples','Couples','Company'),
    ('teammates','Teammates','Company'),('daytime','Daytime','Occasion or setting'),
    ('night','Night','Occasion or setting'),('outdoors','Outdoors','Occasion or setting'),
    ('at-home','At home','Occasion or setting'),('celebration','Celebration','Occasion or setting');
create table template_tag_memberships (
    template_id uuid not null references templates on delete cascade, tag_id text not null references template_tags,
    slot smallint not null check(slot between 1 and 3), primary key(template_id,tag_id), unique(template_id,slot)
);
create index template_tag_filter on template_tag_memberships(tag_id,template_id);

create table template_saves (
    account_id uuid not null references accounts on delete cascade, template_id uuid not null references templates on delete cascade,
    primary key(account_id,template_id)
);
create index template_saves_source on template_saves(template_id);
create table template_favourites (
    account_id uuid not null references accounts on delete cascade, template_id uuid not null references templates on delete cascade,
    primary key(account_id,template_id)
);
create index template_favourites_source on template_favourites(template_id);
create table template_ratings (
    account_id uuid not null, template_id uuid not null, stars smallint not null check(stars between 1 and 5),
    primary key(account_id,template_id),
    foreign key(account_id,template_id) references template_saves(account_id,template_id) on delete cascade
);
create index template_ratings_source on template_ratings(template_id);
create table template_use_contributions (
    audience_id uuid not null references product_consent(audience_id) on delete cascade,
    template_id uuid not null references templates on delete cascade,
    uses bigint not null check(uses>0), primary key(audience_id,template_id)
);
create index template_use_source on template_use_contributions(template_id);
create function adjust_template_counts() returns trigger language plpgsql as $$
declare
    target uuid := coalesce(new.template_id,old.template_id);
    delta integer := case tg_op when 'INSERT' then 1 when 'DELETE' then -1 else 0 end;
begin
    case tg_table_name
    when 'template_ratings' then
        update templates set rating_count=rating_count+delta,star_sum=star_sum+coalesce(new.stars,0)-coalesce(old.stars,0) where id=target;
    when 'template_favourites' then update templates set favourite_count=favourite_count+delta where id=target;
    when 'template_questions' then update templates set question_count=question_count+delta where id=target;
    when 'template_use_contributions' then
        update templates set use_count=use_count+coalesce(new.uses,0)-coalesce(old.uses,0) where id=target;
    end case;
    return null;
end $$;
create trigger count_template_questions after insert or delete on template_questions for each row execute function adjust_template_counts();
create trigger count_template_stars after insert or update or delete on template_ratings for each row execute function adjust_template_counts();
create trigger count_template_favourites after insert or delete on template_favourites for each row execute function adjust_template_counts();
create trigger count_template_uses after insert or update or delete on template_use_contributions for each row execute function adjust_template_counts();
create function clear_template_measurement() returns trigger language plpgsql as $$
begin
    delete from template_use_contributions where audience_id=old.audience_id;
    return new;
end $$;
create trigger clear_template_measurement before update of audience_id on product_consent
    for each row when(old.audience_id is distinct from new.audience_id) execute function clear_template_measurement();

create or replace view measured_accounts as
select c.* from product_consent c join accounts a on a.id=c.account_id
where c.enabled and c.notice_version in (2,3) and a.deleted_at is null and a.suspended_at is null;

create materialized view template_rankings as
with rated as (
    select t.id,t.star_sum,t.rating_count from templates t join accounts a on a.id=t.owner_id
    where t.listed and t.rating_count>0 and a.deleted_at is null and a.suspended_at is null
), prior as (select sum(star_sum)/nullif(sum(rating_count),0) as mean from rated)
select id,round((star_sum+5*mean)/(rating_count+5),8) as score from rated cross join prior;
create unique index template_ranking_id on template_rankings(id);
create index template_rank_order on template_rankings(score desc,id desc);
