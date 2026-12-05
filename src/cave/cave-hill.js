import { capturedRelief } from '../ground-relief.js';
import { mouthDistance } from './cave-space.js';

// A cave mouth opens into a hillside: the forest floor rises over the cave behind the scanned mouth rock.
export const HILL = { front: 7, crest: 20, rise: 10, fall: 48, crestHeight: 13.5, halfWidth: 13, shoulder: 18 };

const smooth = t => { const s = Math.min(1, Math.max(0, t)); return s * s * (3 - 2 * s); };

export function hillHeight(x, z, mouth, hill = HILL) {
  const depth = -mouthDistance({ x, z }, mouth);
  if (depth <= hill.front || depth >= hill.fall) return 0;
  const side = Math.abs((x - mouth.floorCenter[0]) * -mouth.outward[2] + (z - mouth.floorCenter[2]) * mouth.outward[0]);
  const along = depth < hill.crest ? smooth((depth - hill.front) / (hill.crest - hill.front)) : 1 - smooth((depth - hill.crest - hill.rise) / (hill.fall - hill.crest - hill.rise));
  const across = 1 - smooth((side - hill.halfWidth) / hill.shoulder);
  const height = hill.crestHeight * along * across;
  return height > 0 ? height * (1 + capturedRelief(x * 1.7, z * 1.7) * .12) : 0;
}
