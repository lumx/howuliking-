create table approved_photo_sweep (
    singleton boolean primary key check (singleton),
    after_key text not null,
    revision bigint not null
);

insert into approved_photo_sweep (singleton, after_key, revision) values (true, '', 0);
