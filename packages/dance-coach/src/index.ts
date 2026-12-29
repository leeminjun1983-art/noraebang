/**
 * @gk/dance-coach — M12 Dance Coach (work order §14, §16).
 *
 * Public interface:
 *  - rig:           joint angles ("pose") → joint positions; the interface every character draws from
 *  - motion/moves:  the library of practice moves and how poses follow each other on the beat
 *  - routines:      the practice routine at three difficulties (different moves, same tempo)
 *  - choreography:  the document an operator registers for a song, with validation
 *  - timeline:      moves on the beats of one song: parts, current move, pose at a beat
 *  - clock:         tempo, tapping the tempo, position of the video between readings
 *  - practice:      support status of a song, repeating a part, practice progress
 *  - scoring:       comparing camera joint positions with the coach (on the device only)
 *  - jumps:         jumps, from where the feet and hips are in the picture (D-173)
 *  - scene:         camera cuts in a video, and smoothing learned motion (D-109)
 * Plain data and pure functions: no DOM, no network, no rendering (see @gk/dance-characters).
 */
export * from './math';
export * from './rig';
export * from './motion';
export * from './moves';
export * from './routines';
export * from './choreography';
export * from './timeline';
export * from './clock';
export * from './practice';
export * from './info';
export * from './scoring';
export * from './exam';
export * from './learned';
export * from './perform-learned';
export * from './jumps';
export * from './follow';
export * from './detail';
export * from './second-reader';
export * from './scene';
export * from './quality';
export * from './checks';
export * from './finds';
export * from './compare';
export * from './vote';
export * from './review';
export * from './errors';
export * from './audio-align';
export * from './section-align';
export * from './crowd';
