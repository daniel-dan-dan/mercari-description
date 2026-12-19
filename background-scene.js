'use strict';

// A scene uses the original photograph's aspect ratio. The floor line and the
// contact shadow move with the camera; the product is only scaled uniformly.
(function (root) {
  const edge = 320;
  const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
  const plates = { terrace: .576, kids: .687, room: .39 };

  function canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }

  // Find a plausible wall/floor boundary in the unmasked margins. Require
  // agreement across strips on both sides rather than following product edges.
  function lighting(pixels, mask) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < mask.length; i += 3) {
      if (mask[i] < 200) continue;
      r += pixels[i*4]; g += pixels[i*4+1]; b += pixels[i*4+2]; n++;
    }
    const brightness = n ? (r*.213+g*.715+b*.072)/n : 128;
    const hue = b > r ? 36 : g > r ? 28 : 207;
    const gray = i => (pixels[4*i] + 2*pixels[4*i+1] + pixels[4*i+2]) / 4;
    function boundary(start) {
      const hits = [];
      for (let x = start; x < start + 45; x += 4) {
        let peak = 22, at = 0;
        for (let y = 96; y <= 245; y++) {
          const i = y * edge + x;
          if (mask[i-4*edge] > 25 || mask[i] > 25 || mask[i+4*edge] > 25) continue;
          const contrast = Math.abs(gray(i-3*edge) + gray(i-2*edge) - gray(i+3*edge) - gray(i+2*edge)) / 2;
          if (contrast > peak) { peak = contrast; at = y; }
        }
        if (at) hits.push(at);
      }
      hits.sort((a,b) => a-b);
      const median = hits[Math.floor(hits.length / 2)];
      return hits.filter(i => Math.abs(i - median) <= 10).length >= 5 ? median / edge : null;
    }
    const left = boundary(5), right = boundary(270);
    const valid = left !== null && right !== null && Math.abs(right-left) <= .22;
    return { hue, lightness: brightness > 182 ? 75 : brightness > 132 ? 85 : 94,
      line: valid ? (left+right)/2 : .55, tilt: valid ? clamp((right-left)*1.2,-.18,.18) : 0 };
  }

  function perspective(angle, estimate) {
    if (angle === 'front') return { line: .65, tilt: 0 };
    if (angle === 'side') return { line: .53, tilt: estimate.tilt < 0 ? -.16 : .16 };
    if (angle === 'down') return { line: .36, tilt: 0 };
    return { line: clamp(estimate.line,.36,.65), tilt: estimate.tilt };
  }

  function subjectFrame(box, width, height, size) {
    const sx = Math.max(0, box.left - 2) / edge, sy = Math.max(0, box.top - 2) / edge;
    const sw = Math.min(1, (box.right + 3) / edge) - sx;
    const sh = Math.min(1, (box.bottom + 3) / edge) - sy;
    const scale = clamp(Number(size) || 86, 55, 96) / 100 / Math.max(sw, sh);
    const w = sw * width * scale, h = sh * height * scale;
    return { sx, sy, sw, sh, w, h, x:(width-w)/2, y:(height-h)*.59 };
  }

  function prepare(image, mask) {
    const sample = canvas(edge, edge), ctx = sample.getContext('2d');
    ctx.drawImage(image, 0, 0, edge, edge);
    const pixels = ctx.getImageData(0,0,edge,edge).data;
    sample.width = 0;
    return { image, mask, pixels, estimate: lighting(pixels, mask) };
  }

  function drawPlate(ctx, plate, seam, line, tilt) {
    const { width:w, height:h } = ctx.canvas;
    // Piecewise project the wall and floor around their shared edge. Draw
    // integer strips to avoid seams, keeping vertical door frames upright.
    const pw = plate.naturalWidth || plate.width, ph = plate.naturalHeight || plate.height;
    const cut = Math.round(ph * seam);
    // Use the full-resolution asset, independent of the size of its UI thumbnail.
    // Crop the plate for non-square photos, keeping the floor line in frame.
    const cropWidth = Math.min(pw, ph*w/h), cropHeight = Math.min(ph, pw*h/w);
    const left = (pw-cropWidth)/2;
    const wallHeight = Math.round(cropHeight*seam);
    const floorHeight = Math.round(cropHeight*(1-seam));
    const step = tilt ? 2 : w;
    for (let x = 0; x < w; x += step) {
      const span = Math.min(w - x, step), offset = left + x * cropWidth / w;
      const width = span * cropWidth / w;
      const floor = Math.round(h * (line + tilt * ((x+span/2)/w-.5)));
      ctx.drawImage(plate,offset,cut-wallHeight,width,wallHeight,x,0,span,floor);
      ctx.drawImage(plate,offset,cut,width,floorHeight,x,floor,span,h-floor);
    }
  }

  function drawStudio(ctx, scene, estimate) {
    const {width:w, height:h} = ctx.canvas;
    if (scene !== 'auto') {
      ctx.fillStyle = scene === 'gray' ? '#e3e4e6' : '#ffffff';
    } else {
      const {hue,lightness} = estimate;
      const glow = ctx.createRadialGradient(w*.28,h*.15,0,w*.28,h*.15,Math.hypot(w,h)*.8);
      glow.addColorStop(0, 'hsl(' + hue + ' 35% ' + (lightness+5) + '%)');
      glow.addColorStop(.69, 'hsl(' + hue + ' 23% ' + (lightness-4) + '%)');
      glow.addColorStop(1, 'hsl(' + hue + ' 21% ' + (lightness-12) + '%)');
      ctx.fillStyle = glow;
    }
    ctx.fillRect(0,0,w,h);
  }

  function shadow(ctx, x, y, rx, ry, opacity) {
    ctx.save();
    ctx.translate(x,y); ctx.scale(rx,ry);
    const gradient = ctx.createRadialGradient(0,0,0,0,0,1);
    gradient.addColorStop(0, 'rgba(41,29,22,' + opacity + ')');
    gradient.addColorStop(1, 'rgba(41,29,22,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(-1,-1,2,2);
    ctx.restore();
  }

  function drawContact(ctx, mask, box, frame) {
    const {x,y,w,h,sx,sy,sw,sh} = frame;
    const floor = y + (box.bottom/edge - sy) * h/sh;
    shadow(ctx,x+w*.53,floor-h*.026,w*.53,Math.min(w*.14,h*.095),.19);
    // Separate wheels or feet get a tight contact shadow at their own height.
    let start = -1, bottom = -1;
    const cutoff = box.bottom - Math.max(3, Math.round((box.bottom-box.top)*.14));
    for (let col=box.left; col<=box.right+1; col++) {
      let row = box.bottom;
      if (col > box.right) row = -1;
      while (row>=cutoff && row>=0 && mask[row*edge+col]<128) row--;
      if (row>=cutoff && row>=0) {
        if (start<0) start=col;
        bottom = Math.max(bottom, row);
      } else if (start>=0) {
        const px = x + ((col+start)/2/edge - sx) * w/sw;
        const py = y + ((bottom+1)/edge - sy) * h/sh;
        shadow(ctx,px,py,Math.max(w*.055,(col-start)*w/sw/edge*.64),ctx.canvas.height*.012,.26);
        start = bottom = -1;
      }
    }
  }

  function render(target, source, { scene, plate, angle, size, mode, maxEdge }) {
    const { image, mask, estimate } = source;
    const scale = maxEdge / Math.max(image.width, image.height);
    const w = Math.max(1, Math.round(image.width*scale)), h = Math.max(1, Math.round(image.height*scale));
    if (target.width !== w) target.width = w;
    if (target.height !== h) target.height = h;
    const ctx = target.getContext('2d');
    if (mode === 'original') { ctx.drawImage(image,0,0,w,h); return; }
    const alpha = canvas(edge,edge), ac = alpha.getContext('2d'), data = ac.createImageData(edge,edge);
    const repair = mode === 'repair';
    for (let i=0; i<mask.length; i++) {
      if (repair) {
        data.data[i*4] = 246; data.data[i*4+1] = 70; data.data[i*4+2] = 95;
        data.data[i*4+3] = (255-mask[i]) * .55;
      } else data.data[i*4+3] = (mask[i]-48) * 255 / 155;
    }
    ac.putImageData(data,0,0);
    if (repair) {
      ctx.drawImage(image,0,0,w,h); ctx.drawImage(alpha,0,0,w,h);
      alpha.width = 0;
      return;
    }
    const box = root.MercariBackgroundEngine.bounds(mask);
    const frame = subjectFrame(box,w,h,size);
    if (scene === 'generated') {
      // A generated plate has no known floor seam. Preserve its own perspective.
      const pw = plate.naturalWidth || plate.width, ph = plate.naturalHeight || plate.height;
      const ratio = Math.max(w / pw, h / ph);
      ctx.drawImage(plate, (w - pw*ratio)/2, (h - ph*ratio)/2, pw*ratio, ph*ratio);
    } else if (Object.prototype.hasOwnProperty.call(plates,scene)) {
      const camera = perspective(angle,estimate);
      drawPlate(ctx,plate,plates[scene],Math.min(camera.line,(frame.y+frame.h)/h-.11),camera.tilt);
    } else drawStudio(ctx,scene,estimate);
    drawContact(ctx,mask,box,frame);
    const fg = canvas(w,h), fc = fg.getContext('2d');
    const {sx,sy,sw,sh,x,y,w:dw,h:dh} = frame;
    fc.imageSmoothingQuality = 'high';
    fc.drawImage(image,sx*image.width,sy*image.height,sw*image.width,sh*image.height,x,y,dw,dh);
    fc.globalCompositeOperation = 'destination-in';
    fc.drawImage(alpha,sx*edge,sy*edge,sw*edge,sh*edge,x,y,dw,dh);
    ctx.drawImage(fg,0,0);
    // Release scratch space promptly on iOS.
    fg.width = alpha.width = 0;
  }
  const api = { prepare, render, lighting, perspective, subjectFrame };
  root.MercariBackgroundScene = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis);
