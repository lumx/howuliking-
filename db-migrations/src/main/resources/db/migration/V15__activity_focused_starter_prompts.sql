update template_questions q
set prompt = case q.position
    when 1 then 'Sound quality'
    when 2 then 'Playlist variety'
end
from templates t
where q.template_id = t.id
    and t.id = '3ab566dd-2267-4b81-8cc6-324241ac64ab'
    and t.owner_id is null
    and q.position in (1, 2);
