'use strict';
const assert = require('node:assert/strict');
const { bounds } = require('../background-engine.js');
const { lighting, perspective, subjectFrame, prepare, render } = require('../background-scene.js');
const near = (value, expected, delta = 1e-6) => assert.ok(Math.abs(value - expected) <= delta, value + ' ≈ ' + expected);

// Product with separated legs, surrounded by a wall/floor boundary.
function fixture(left, right, rgb = [201,40,30]) {
  const mask = new Uint8ClampedArray(320 * 320), pixels = new Uint8ClampedArray(mask.length * 4);
  for (let y = 0; y < 320; y++) for (let x = 0; x < 320; x++) {
    const i = y * 320 + x;
    const wall = y < left + (right-left) * x / 319;
    const product = x >= 75 && x < 245 && y >= 40 && y < 280 && (y < 210 || x < 90 || x >= 230);
    mask[i] = product ? 255 : 0;
    pixels.set(product ? rgb : wall ? [240,235,230] : [130,120,110], 4*i);
    pixels[4*i+3] = 255;
  }
  return { pixels, mask, estimate: lighting(pixels,mask) };
}
const shot = fixture(127,172);
near(shot.estimate.line, 149.5/320, 3/320);
assert.ok(shot.estimate.tilt > .1);
assert.ok(fixture(172,127).estimate.tilt < -.1);
const level = fixture(200,200).estimate;
near(level.line, 200/320, 3/320);
assert.equal(level.tilt, 0);
const noBoundary = fixture(0,0).estimate;
assert.equal(noBoundary.tilt, 0);
const occluded = shot.mask.slice();
for (let i = 0; i < 320; i++) occluded.fill(255, 320*i, 320*i+55);
for (const fallback of [lighting(shot.pixels, occluded), fixture(100,240).estimate]) {
  assert.equal(fallback.line, noBoundary.line, 'do not infer a floor from one side or conflicting edges');
  assert.equal(fallback.tilt, 0);
}
assert.deepEqual(perspective('auto', shot.estimate), { line:shot.estimate.line, tilt:shot.estimate.tilt });
const front = perspective('front', shot.estimate), down = perspective('down',shot.estimate);
assert.ok(down.line < shot.estimate.line && front.line > shot.estimate.line);
assert.equal(front.tilt, 0);
assert.equal(down.tilt, 0);
assert.ok(perspective('side', level).tilt > 0);
assert.ok(perspective('side', fixture(172,127).estimate).tilt < 0);
assert.ok(perspective('auto', { line:0, tilt:0 }).line >= down.line);
assert.ok(perspective('auto', { line:1, tilt:0 }).line <= front.line);

// Only the product affects the colour. Provide contrast for light as well as dark subjects.
assert.equal(shot.estimate.hue, level.hue);
assert.notEqual(shot.estimate.hue, fixture(200,200,[25,75,210]).estimate.hue);
const lightness = c => fixture(200,200,[c,c,c]).estimate.lightness;
assert.ok(lightness(15) > lightness(149) && lightness(149) > lightness(250));

for (const [width,height] of [[1080,1080],[720,1280],[1600,900]]) {
  for (const box of [bounds(shot.mask), {left:0,top:0,right:319,bottom:319},
    {left:0,top:0,right:11,bottom:261},{left:18,top:307,right:319,bottom:319}]) {
    for (const size of [55,86,96,-40,999]) {
      const {sx,sy,sw,sh,x,y,w,h} = subjectFrame(box,width,height,size);
      assert.ok(sx >= 0 && sy >= 0 && sx+sw <= 1 && sy+sh <= 1);
      assert.ok(sx <= box.left/320 && sy <= box.top/320);
      assert.ok(sx+sw >= (box.right+1)/320 && sy+sh >= (box.bottom+1)/320);
      assert.ok(x >= 0 && y >= 0 && x+w <= width && y+h <= height);
      near(w/h, sw*width/(sh*height));
      near(Math.max(w/width,h/height), Math.min(96,Math.max(55,size))/100);
    }
  }
}

// Observe the compositing operations without depending on a browser or canvas package.
function canvas() {
  const draws = [], fills = [], shadows = [];
  const result = { draws, fills, shadows, getContext: () => ctx };
  const ctx = {
    canvas:result, save(){}, restore(){}, scale(){}, translate(x,y){ shadows.push([x,y]); },
    createRadialGradient() { return { stops:[], addColorStop(at,color) { this.stops.push([at,color]); } }; },
    fillRect(){ fills.push(this.fillStyle); }, drawImage(...args){ draws.push(args); },
    createImageData(w,h){ return { data:new Uint8ClampedArray(w*h*4) }; },
    getImageData(){ return { data:shot.pixels }; }, putImageData(image){ result.alpha = image.data; },
  };
  return result;
}
global.document = { createElement:canvas };
const image = { width:900, height:1600 }, plate = { width:1254, height:1254 };
const before = shot.mask.slice(), source = prepare(image,shot.mask);
assert.deepEqual(source.estimate,shot.estimate);
function view(scene, angle = 'auto', mode = 'result') {
  const target = canvas();
  render(target,source,{ scene,angle,mode,plate,size:86,maxEdge:720 });
  assert.deepEqual([target.width,target.height],[405,720]);
  return target;
}
assert.deepEqual(view('kids','auto','original').draws, [[image,0,0,405,720]]);
const repair = view('room','auto','repair');
assert.equal(repair.draws[0][0],image);
assert.ok(repair.draws[1][0].alpha[3] > 0);
assert.equal(repair.draws[1][0].alpha[4*(120*320+120)+3],0);
assert.notEqual(view('white').fills[0], view('gray').fills[0]);
assert.match(view('auto').fills[0].stops[0][1], new RegExp('hsl\\(' + source.estimate.hue + ' '));
for (const scene of ['room','kids','terrace']) {
  for (const angle of ['auto','front','down','side']) {
    const target = view(scene,angle);
    const wall = target.draws.filter(call => call[0] === plate && call[6] === 0);
    assert.ok(wall.length > 0);
    near(wall.reduce((sum,call) => sum+call[7],0),target.width);
    near((wall[0][8]+wall.at(-1)[8])/2, target.height * perspective(angle,shot.estimate).line, 1);
    assert.equal(wall[0][8] < wall.at(-1)[8], angle === 'side' || angle === 'auto');
    assert.ok(target.shadows.length >= 2, 'separate contact shadows for the legs');
    const fg = target.draws.at(-1)[0];
    assert.equal(fg.draws[0][0], image);
    assert.equal(fg.draws[1][0].alpha[3], 0, 'remove background');
    assert.equal(fg.draws[1][0].alpha[4*(120*320+120)+3], 255, 'retain subject');
    assert.deepEqual(fg.draws[0].slice(5),fg.draws[1].slice(5), 'mask stays aligned');
  }
}
assert.deepEqual(shot.mask,before);
console.log('PASS background perspective, subject colours, photo proportions, contact shadows, compare and repair');
