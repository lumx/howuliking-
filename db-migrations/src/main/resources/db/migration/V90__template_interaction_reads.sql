-- V2 already owns this table. Older writers keep their three V1 tables and constraints.
-- Use disjoint branches so account and edition filters can reach the source indexes.
do $$
begin
    if current_schema() <> 'howuliking_v2' then
        create view template_interactions with (security_invoker=true) as
        select s.account_id, s.template_id, true as saved, f.account_id is not null as favourite, r.stars
        from template_saves s
        left join template_favourites f using(account_id,template_id)
        left join template_ratings r using(account_id,template_id)
        union all
        select f.account_id, f.template_id, false, true, null::smallint
        from template_favourites f
        where not exists (select from template_saves s
            where s.account_id=f.account_id and s.template_id=f.template_id);
    end if;
end $$;
