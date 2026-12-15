/**
 * Public compatibility entry point for template discovery.
 *
 * The implementation lives in `discovery/` so route consumers can keep their
 * existing imports while cards and directory state remain independently
 * testable.
 */
export { DirectoryBrowser } from './discovery/directory-browser';
export { ListingCard } from './discovery/listing-card';
export { publicTemplateUnavailable } from './discovery/constants';
