export const SEARCH_ERRORS = {
  /** No usable provider: the API key is missing or was rejected. Users can still add songs by link. */
  SEARCH_PROVIDER_NOT_CONFIGURED: 'SEARCH_PROVIDER_NOT_CONFIGURED',
  /** The provider's daily quota (or the operator's budget) is used up. */
  SEARCH_QUOTA_EXCEEDED: 'SEARCH_QUOTA_EXCEEDED',
  /** The provider failed or could not be reached; trying again later can work. */
  SEARCH_PROVIDER_ERROR: 'SEARCH_PROVIDER_ERROR',
  SEARCH_QUERY_INVALID: 'SEARCH_QUERY_INVALID',
  /** The video does not exist, is private, or cannot be embedded. */
  SEARCH_VIDEO_NOT_FOUND: 'SEARCH_VIDEO_NOT_FOUND',
} as const;

export type SearchErrorCode = (typeof SEARCH_ERRORS)[keyof typeof SEARCH_ERRORS];
