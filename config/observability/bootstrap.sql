select 'create role rating_diag_view login connection limit 3' where not exists
    (select from pg_roles where rolname = 'rating_diag_view') \gexec
alter role rating_diag_view password :'view_password';
alter role rating_diag_view in database :"app_db" set search_path to :"schema";
select format('grant usage on schema %I to rating_diag_view', :'schema')
    where exists (select from pg_namespace where nspname = :'schema') \gexec
select format('grant select on %I.mobile_diagnostics_operator to rating_diag_view', :'schema')
    where to_regclass(format('%I.mobile_diagnostics_operator', :'schema')) is not null \gexec

select 'create role rating_pg_metrics login connection limit 3' where not exists
    (select from pg_roles where rolname = 'rating_pg_metrics') \gexec
alter role rating_pg_metrics password :'metrics_password';
grant pg_monitor to rating_pg_metrics;

select 'create role rating_crash login connection limit 8' where not exists
    (select from pg_roles where rolname = 'rating_crash') \gexec
alter role rating_crash password :'crash_password';
select 'create database rating_crash owner rating_crash' where not exists
    (select from pg_database where datname = 'rating_crash') \gexec
revoke connect, temporary on database rating_crash from public;
