insert into templates (id, name) values
    ('3ab566dd-2267-4b81-8cc6-324241ac64ab', 'Karaoke'),
    ('6986dde7-62c6-4560-8431-67f2d9eaecf6', 'Game night'),
    ('dbb933f2-8ba9-4a3b-9658-2ac04609c566', 'Kitchen experiment');

insert into template_questions (template_id, position, prompt) values
    ('3ab566dd-2267-4b81-8cc6-324241ac64ab', 0, 'Song choice'),
    ('3ab566dd-2267-4b81-8cc6-324241ac64ab', 1, 'Stage presence'),
    ('3ab566dd-2267-4b81-8cc6-324241ac64ab', 2, 'Commitment'),
    ('6986dde7-62c6-4560-8431-67f2d9eaecf6', 0, 'Teamwork'),
    ('6986dde7-62c6-4560-8431-67f2d9eaecf6', 1, 'Creativity'),
    ('6986dde7-62c6-4560-8431-67f2d9eaecf6', 2, 'Final move'),
    ('dbb933f2-8ba9-4a3b-9658-2ac04609c566', 0, 'Flavor'),
    ('dbb933f2-8ba9-4a3b-9658-2ac04609c566', 1, 'Presentation'),
    ('dbb933f2-8ba9-4a3b-9658-2ac04609c566', 2, 'Would make again');
