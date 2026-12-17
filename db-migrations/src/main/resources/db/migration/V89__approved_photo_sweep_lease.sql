-- Coordinate bucket listings without holding a database transaction during storage calls.
alter table approved_photo_sweep add column lease_until timestamptz;
