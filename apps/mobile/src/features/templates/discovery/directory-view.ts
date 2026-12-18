import type { TemplateSort } from '@howuliking/api-client';
import { createListPosition } from '../template-list-scroll';
import type { DefaultSort } from './constants';

type DirectoryFilters = { q: string; tags: string[]; minRating?: number; browseSort?: DefaultSort; searchSort?: TemplateSort };

export function createDirectoryView(author?: string) {
  const position = createListPosition();
  let filters: DirectoryFilters = { q: author ? '@' + author : '', tags: [] };
  let loaded: { key: string; depth: number } | undefined;
  return {
    position,
    getFilters: () => filters,
    saveFilters: (next: DirectoryFilters) => { filters = next; },
    getDepth: (key: string) => loaded?.key === key ? loaded.depth : 1,
    saveDepth: (key: string, depth: number) => { loaded = { key, depth }; },
    forgetResults: () => { loaded = undefined; position.write(undefined, 0); },
  };
}
