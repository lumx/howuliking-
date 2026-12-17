do $$
begin
    if current_schema() is distinct from 'howuliking_v2' then raise exception 'Expected the isolated rewrite schema'; end if;
end $$;
drop view template_ratings, template_favourites, template_saves;
