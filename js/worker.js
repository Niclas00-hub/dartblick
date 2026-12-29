import { Detector } from './detector.js';

let detector = null;
onmessage = ({ data }) => {
  if (data.type === 'setup') {
    detector = new Detector(data.m, data.width, data.height, data.foot, data.camHeight);
  } else if (data.type === 'reset') {
    detector?.reset();
  } else if (data.type === 'frame') {
    const rgba = new Uint8ClampedArray(data.pixels), luma = new Uint8Array(rgba.length / 4);
    for (let i = 0, j = 0; i < luma.length; i++, j += 4) luma[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
    const event = detector?.process(luma, data.time) ?? null;
    postMessage({ event, state: detector?.state });
  }
};
