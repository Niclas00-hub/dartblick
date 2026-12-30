import { Detector, toRGB } from './detector.js';
import { findBoard } from './finder.js';

let detector = null, player = null;
onmessage = ({ data }) => {
  if (data.type === 'find') {
    postMessage({ found: findBoard(new Uint8ClampedArray(data.pixels), data.w, data.h) });
  } else if (data.type === 'setup') {
    const lengths = detector?.lengths;
    detector = new Detector(data.m, data.foot, data.camHeight);
    if (lengths) detector.lengths = lengths;
    detector.setPlayer(player);
  } else if (data.type === 'aim') {
    detector?.aim(data.m, data.foot, data.camHeight);
  } else if (data.type === 'player') {
    player = data.id; detector?.setPlayer(player);
  } else if (data.type === 'reset') {
    detector?.reset();
  } else if (data.type === 'frame') {
    const rgba = new Uint8ClampedArray(data.pixels), luma = new Uint8Array(rgba.length / 4);
    for (let i = 0, j = 0; i < luma.length; i++, j += 4) luma[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
    const event = detector?.process({ data: luma, w: data.w, h: data.h, rgba }, data.time) ?? null;
    if (event && event.type !== 'cleared') {
      event.views = { from: toRGB(detector.evidence.from), to: toRGB(detector.evidence.to) };
      const { foot, height, tipLength, last } = detector.locator;
      event.pose = { foot, height, tipLength, seen: last?.seen, length: last?.length };
    }
    postMessage({ event, state: detector?.state });
  } else if (data.type === 'views') {
    postMessage({ views: detector?.empty && detector.latest ? { from: toRGB(detector.empty), to: toRGB(detector.latest) } : null, pose: detector && { foot: detector.locator.foot, height: detector.locator.height } });
  }
};
