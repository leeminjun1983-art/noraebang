/**
 * `@gk/rooms` — M07 / M08 room domain shared by the server and the browsers: state, rights,
 * invitation codes and the messages of the room connection. No validation library in here
 * (browser bundle); the server's message schemas are in `@gk/rooms/server`.
 */
export * from './types';
export * from './errors';
export * from './codes';
export * from './sanitize';
export * from './permissions';
export * from './protocol';
export * from './state';
