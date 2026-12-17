-- Fail before the shared migration chain can run against an existing application database.
do $$
begin
    if current_schema() is distinct from 'howuliking_v2'
        or current_database() = 'howuliking_live'
        or to_regnamespace('howuliking') is not null then
        raise exception 'Rewrite requires a separate database and the howuliking_v2 schema';
    end if;
end $$;
