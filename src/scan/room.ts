/** Room for the object, in millimetres: half sizes of its place on the table, and the tallest object. */
export interface Room { halfW: number; halfD: number; height: number }
export const ROOM: Room = { halfW: 64, halfD: 98, height: 260 };
