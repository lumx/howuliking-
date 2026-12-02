insert into templates (id, name) values
    ('b3020e5b-1262-4105-b1f0-2a75ec4b6b3d', 'Sunday brunch');

insert into template_questions (template_id, position, prompt) values
    ('b3020e5b-1262-4105-b1f0-2a75ec4b6b3d', 0, 'Food'),
    ('b3020e5b-1262-4105-b1f0-2a75ec4b6b3d', 1, 'Drinks'),
    ('b3020e5b-1262-4105-b1f0-2a75ec4b6b3d', 2, 'Atmosphere');

insert into template_tag_memberships (template_id, tag_id, slot) values
    ('b3020e5b-1262-4105-b1f0-2a75ec4b6b3d', 'brunch', 1);
