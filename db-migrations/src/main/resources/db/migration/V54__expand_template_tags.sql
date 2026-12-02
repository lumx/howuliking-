-- Keep tag IDs and template memberships stable while refining the picker groups.
update template_tags as tag
set group_name = regrouped.group_name
from (values
    ('brunch', 'Food & drink'),
    ('cooking', 'Food & drink'),
    ('food', 'Food & drink'),
    ('games', 'Games & entertainment'),
    ('karaoke', 'Games & entertainment'),
    ('gym', 'Sports & fitness'),
    ('celebration', 'Occasion'),
    ('at-home', 'Setting'),
    ('outdoors', 'Setting'),
    ('daytime', 'Time of day'),
    ('night', 'Time of day')
) as regrouped(id, group_name)
where tag.id = regrouped.id;

insert into template_tags (id, label, group_name) values
    ('coffee', 'Coffee', 'Food & drink'),
    ('drinks', 'Drinks', 'Food & drink'),
    ('movies', 'Movies', 'Games & entertainment'),
    ('music', 'Music', 'Games & entertainment'),
    ('trivia', 'Trivia', 'Games & entertainment'),
    ('sports', 'Sports', 'Sports & fitness'),
    ('walking', 'Walking', 'Sports & fitness'),
    ('coworkers', 'Coworkers', 'Company'),
    ('birthday', 'Birthday', 'Occasion'),
    ('date-night', 'Date night', 'Occasion'),
    ('restaurant', 'Restaurant', 'Setting');
