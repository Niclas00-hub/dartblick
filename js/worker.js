import { Detector, toRGB } from './detector.js';
import { findBoard } from './finder.js';
import { setBoard } from './board.js';

let prefer = null, detector = null, player = null, known = null;
onmessage = ({ data }) => {
  if (data.type === 'find') {
    const found = findBoard(new Uint8ClampedArray(data.pixels), data.w, data.h, prefer ?? data.prefer);
    prefer = found?.kind ?? prefer;
    postMessage({ found });
  } else if (data.type === 'setup') {
    setBoard(data.board);
    detector = new Detector(data.m, data.foot, data.camHeight);
    detector.setPlayer(player, known);
  } else if (data.type === 'aim') {
    detector?.aim(data.m, data.foot, data.camHeight);
  } else if (data.type === 'player') {
    player = data.id; known = data.lengths; detector?.setPlayer(player, known);
  } else if (data.type === 'reset') {
    detector?.reset();
  } else if (data.type === 'frame') {
    const rgba = new Uint8ClampedArray(data.pixels), luma = new Uint8Array(rgba.length / 4);
    for (let i = 0, j = 0; i < luma.length; i++, j += 4) luma[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
    const event = detector?.process({ data: luma, w: data.w, h: data.h, rgba }, data.time) ?? null;
    if (event && event.type !== 'cleared') {
      event.views = { from: toRGB(detector.evidence.from), to: toRGB(detector.evidence.to) };
      event.learned = { player, lengths: known = detector.lengths.get(player) ?? known };
      const { foot, height, tipLength, last } = detector.locator;
      event.pose = { foot, height, tipLength, seen: last?.seen, length: last?.length };
    }
    postMessage({ event, state: detector?.state });
  } else if (data.type === 'views') {
    postMessage({ views: detector?.empty && detector.latest ? { from: toRGB(detector.empty), to: toRGB(detector.latest) } : null, pose: detector && { foot: detector.locator.foot, height: detector.locator.height, stuck: detector.darts, state: detector.state } });
  }
};
