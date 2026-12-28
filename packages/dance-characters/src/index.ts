/**
 * @gk/dance-characters — M13 dance characters (work order §15).
 *
 * Public interface:
 *  - definitions: the characters as plain data, the operator's catalog, choosing with fallback
 *  - figure:      character + joints of the common rig → list of simple shapes
 *  - render2d / render3d: the two views that draw such a list (3D loads Three.js on first use)
 *  - stage:       keeps a character on screen: basic dancer when a character fails, 2D when 3D fails
 *  - scenery:     a stage round the dancer with its effects, as much as the device can draw (3D only)
 * Motion lives in @gk/dance-coach; nothing here knows a dance move.
 */
export * from './definitions';
export * from './figure';
export * from './renderer';
export * from './render2d';
export * from './render3d';
export * from './model3d';
export * from './shadow';
export * from './stage';
export * from './scenery';
