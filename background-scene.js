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

  // The Mac returns a single-channel PNG, never a URL or a replacement product.
  // Reject a malformed, oversize or incorrectly oriented outline before decoding.
  async function readOutline(encoded, image) {
    if (typeof encoded !== 'string' || encoded.length > 427000 ||
        !encoded.startsWith('iVBORw0KGgoAAAANSUhEUg') || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null;
    const header = atob(encoded.slice(0,40));
    const number = i => header.charCodeAt(i) * 256 + header.charCodeAt(i+1);
    const w = number(18), h = number(22);
    if (number(16) || number(20) || !w || !h || w > 1280 || h > 1280 ||
        number(24) !== 0x0800 || Math.abs(w*image.height - h*image.width) > Math.max(image.width,image.height)*2) return null;
    const outline = new Image();
    outline.src = 'data:image/png;base64,' + encoded;
    await outline.decode();
    if (outline.naturalWidth !== w || outline.naturalHeight !== h) return null;
    const c = canvas(w,h);
    try {
      const ctx = c.getContext('2d');
      ctx.drawImage(outline,0,0);
      const fine = ctx.getImageData(0,0,w,h).data.filter((_, i) => i%4 === 0);
      c.width = c.height = edge;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(outline,0,0,edge,edge);
      const small = ctx.getImageData(0,0,edge,edge).data.filter((_, i) => i%4 === 0);
      return validMask(small) ? {w,h,fine,small} : null;
    } finally { c.width = 0; }
  }

  function validMask(mask) {
    if (mask?.length !== edge*edge) return false;
    let n = 0;
    for (const v of mask) if (v >= 128) n++;
    return n >= mask.length * .01 && n <= mask.length * .98;
  }

  // Compare only contested areas. Sample nearby places where both detectors
  // agree. A change in colour matters more than a gradual change in brightness.
  const directions = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
  function localEvidence(pixels, a, b, i) {
    const x = i%edge, y = Math.floor(i/edge);
    let fg = 300, bg = 300;
    for (const r of [1,2,3,5,8,12,17,24,34,48]) {
      for (const [dx,dy] of directions) {
        const u = x + dx*r, v = y + dy*r;
        if (u<0 || v<0 || u>=edge || v>=edge) continue;
        const j = v*edge + u;
        const inside = a[j]>192 && b[j]>192;
        if (!inside && (a[j]>48 || b[j]>48)) continue;
        const dr = pixels[4*i]-pixels[4*j], dg = pixels[4*i+1]-pixels[4*j+1], db = pixels[4*i+2]-pixels[4*j+2];
        const score = (Math.abs(dr)+Math.abs(dg)+Math.abs(db))/3 + Math.abs(dr-db) + Math.abs(dr-dg) + r*.6;
        if (inside) fg = Math.min(fg,score);
        else bg = Math.min(bg,score);
      }
    }
    return {fg,bg};
  }

  // Rescue fading parts connected to a firm silhouette, e.g. a dark tyre.
  // Keep the radius and area bounded. Never fill a hole based on shape alone.
  function connectedEdges(mask, pixels, genre) {
    const box = root.MercariBackgroundEngine.bounds(mask);
    const lower = Math.floor((box.top+box.bottom)/2)*edge;
    const result = mask.slice(), queue = new Int32Array(mask.length);
    const depth = new Uint8Array(mask.length);
    let head = 0, tail = 0;
    for (let i=0; i<mask.length; i++) if (i>=lower && mask[i]>=160) {
      queue[tail++] = i; depth[i] = 1;
    }
    const start = tail;
    while (head < tail) {
      const i = queue[head++];
      if (depth[i] >= 26) continue;
      for (const j of [i-1,i+1,i-edge,i+edge]) {
        if (j < lower || j >= mask.length || depth[j] || mask[j]<30 || Math.abs(i%edge-j%edge)>1) continue;
        const delta = Math.max(Math.abs(pixels[4*i]-pixels[4*j]),Math.abs(pixels[4*i+1]-pixels[4*j+1]),
          Math.abs(pixels[4*i+2]-pixels[4*j+2]));
        if (delta > 33) continue;
        depth[j] = depth[i]+1;
        queue[tail++] = j;
        result[j] = Math.max(mask[j],Math.min(255,(mask[j]-25)*4));
      }
    }
    if (tail-start > start*.22) return mask.slice();
    if (genre==='shoes' || genre==='snow') {
      // A pale sole can disappear entirely against the floor. Only extend
      // below an existing dark base if the material contrasts with the floor
      // sampled directly under it. Keep edits within the original footprint.
      const reach = Math.min(25,Math.floor((box.bottom-box.top)*.09));
      for (let x=box.left; x<=box.right; x++) {
        let y = box.bottom;
        while (y>box.bottom-reach && mask[y*edge+x]<140) y--;
        const base = 4*(y*edge+x), floor = 4*(Math.min(edge-1,box.bottom+7)*edge+x);
        if (mask[y*edge+x]<140 || pixels[base+1]>182 || pixels[floor+2]<100 ||
            y+2>=edge || pixels[base+edge*8+2]<pixels[floor+2]+16) continue;
        for (let row=y+1; row<=Math.min(y+reach,edge-1,box.bottom+4); row++) {
          const i = row*edge+x;
          const blue = pixels[4*i+2];
          if (row>y+1 && (blue < pixels[floor+2]+11 || pixels[4*i+1]<174)) break;
          result[i] = 255;
        }
      }
    }
    return result;
  }

  // Wood often casts a dark shadow onto the wall behind chair slats. Use
  // warmth only when the agreed upper foreground and wall have disjoint
  // colour distributions. Do not infer anything about a mixed-colour item.
  function woodContrast(a,b,pixels) {
    const fg=[], bg=[];
    for (let i=0; i<a.length/2; i+=3) {
      const warmth = pixels[4*i]-pixels[4*i+2];
      if (a[i]>218 && b[i]>218) fg.push(warmth);
      if (a[i]<25 && b[i]<25) bg.push(warmth);
    }
    if (fg.length<300 || bg.length<300) return 0;
    const wood = fg.sort((x,y)=>x-y)[Math.floor(fg.length*.25)];
    const wall = bg.sort((x,y)=>x-y)[Math.floor(bg.length*.9)];
    return wood>wall+13 && wood>=45 ? wood : 0;
  }

  async function prepareCover(image, mask, guide) {
    let detail = null;
    if (guide?.outline) {
      try { detail = await readOutline(guide.outline,image); }
      catch (_) { /* A damaged optional outline must not block local cutout. */ }
    }
    const local = validMask(mask);
    if (!local && !detail) throw Error('商品の輪郭を確認できませんでした。');
    const source = prepare(image, local ? mask : detail.small);
    const {genre,support,pitch,light,slope} = guide || {};
    source.guide = {genre,support,pitch,light,slope};
    let uncertain = !local || (!!guide?.outline && !detail) || genre === 'glass';
    const a = source.mask, b = detail?.small;
    const result = new Uint8ClampedArray(b || a);
    if (local && b) {
      let common = 0, union = 0;
      for (let i=0; i<a.length; i++) {
        if (a[i]>=128 && b[i]>=128) common++;
        if (a[i]>=128 || b[i]>=128) union++;
      }
      const overlap = common/union;
      if (overlap < .85) uncertain = true;
      if (overlap < .38) {
        // Different subjects or alignment. Don't glue unrelated regions together.
        detail = null;
      } else {
        const wood = overlap<.85 && genre==='furniture' ? woodContrast(a,b,source.pixels) : 0;
        for (let i=0; i<a.length; i++) {
          if (wood && i<a.length/2 && Math.abs(a[i]-b[i])>24) {
            const warmth = source.pixels[4*i]-source.pixels[4*i+2];
            const weight = clamp((warmth-wood+5)/10,0,1);
            result[i] = Math.min(a[i],b[i]) + Math.abs(a[i]-b[i])*weight;
            continue;
          }
          if (Math.abs(a[i]-b[i]) < 80) continue;
          const {fg,bg} = localEvidence(source.pixels,a,b,i);
          if (a[i]>b[i] && fg+8 < bg && fg<(overlap<.88 ? 21 : 65)) result[i] = a[i];
          // Preserve details found by the high resolution detector when the
          // masks mostly agree (including light heels against light floors).
          if (overlap<.88 && !wood && b[i]>a[i] && bg+8 < fg) result[i] = a[i];
        }
      }
    }
    source.mask = detail ? result : connectedEdges(a, source.pixels, genre);
    if (detail) source.detail = detail;
    const box = root.MercariBackgroundEngine.bounds(source.mask);
    const initial = root.MercariBackgroundEngine.bounds(a);
    // A long cord or a second item can be absent despite high area overlap.
    if (Object.keys(box).some(k=>Math.abs(box[k]-initial[k])>edge*.08)) uncertain = true;
    if (!detail && ['snow','shoes','stroller','mobility','furniture','bike'].includes(genre)) uncertain = true;
    source.uncertain = uncertain || Math.min(box.left,box.top,edge-1-box.right,edge-1-box.bottom)<2;
    source.estimate = lighting(source.pixels, source.mask);
    return source;
  }

  // Preserve native detail, including subpixel rails. Only the difference from
  // the downsampled outline is enlarged. Recompute on every edit, so strokes on
  // the editable 320 mask take precedence over the original high-res outline.
  function coverAlpha(source, frameBox) {
    const { image, mask, detail } = source;
    const scale = Math.min(1,1280/Math.max(image.width,image.height));
    const w = detail?.w || Math.max(1,Math.round(image.width*scale));
    const h = detail?.h || Math.max(1,Math.round(image.height*scale));
    const alpha = canvas(w,h), ctx = alpha.getContext('2d');
    const edits = canvas(edge,edge), ec = edits.getContext('2d');
    const changes = ec.createImageData(edge,edge);
    for (let i=0; i<mask.length; i++) {
      const initial = detail ? detail.small[i] : 0;
      const change = mask[i] - initial;
      if (change>0) changes.data[4*i] = 255*change/(255-initial);
      if (change<0) changes.data[4*i+1] = -255*change/initial;
      changes.data[4*i+3] = 255;
    }
    ec.putImageData(changes,0,0);
    ctx.drawImage(edits,0,0,w,h);
    edits.width = 0;
    const out = ctx.getImageData(0,0,w,h);
    let left=w, top=h, right=-1, bottom=-1;
    for (let i=0; i<w*h; i++) {
      const initial = detail ? detail.fine[i] : 0;
      const value = initial + (out.data[4*i]*(255-initial)-out.data[4*i+1]*initial)/255;
      out.data[i*4] = out.data[i*4+1] = 0;
      out.data[i*4+3] = (value-24)*255/192;
      if (frameBox && detail && value>=128) {
        const x=i%w, y=Math.floor(i/w);
        left=Math.min(x,left); top=Math.min(y,top);
        right=Math.max(x,right); bottom=Math.max(y,bottom);
      }
    }
    // Preserve fine wires that can fall below 50% opacity when reduced to 320.
    if (right>=0) {
      frameBox.left = Math.min(frameBox.left,Math.floor(left*edge/w));
      frameBox.top = Math.min(frameBox.top,Math.floor(top*edge/h));
      frameBox.right = Math.max(frameBox.right,Math.ceil((right+1)*edge/w)-1);
      frameBox.bottom = Math.max(frameBox.bottom,Math.ceil((bottom+1)*edge/h)-1);
    }
    ctx.putImageData(out,0,0);
    return alpha;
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

  // Trace the lower silhouette. A drop between adjacent columns separates
  // front and rear feet, even when the camera sees them at different heights.
  function drawGround(ctx, mask, box, frame, guide, pitch) {
    const {x,y,w,h,sx,sy,sw,sh} = frame;
    const dx = w/(sw*edge), dy = h/(sh*edge);
    const side = guide?.light==='右光' ? -1 : guide?.light==='左光' ? 1 : 0;
    const depth = guide?.light==='逆光' ? 1 : -1;
    const tilt = guide?.slope==='右上がり' ? -.08 : guide?.slope==='右下がり' ? .08 : 0;
    const height = box.bottom-box.top;
    const cutoff = box.bottom-Math.max(3,height*clamp(.17+pitch*.003,.14,.36));
    const plane = clamp(.025+pitch*.001,.02,.09);
    function contact(first,last,bottom) {
      if (last-first<1 || (bottom < box.bottom-height*.1 && last-first>(box.right-box.left)*.22)) return;
      const px = x+((first+last+1)/2-sx*edge)*dx;
      const py = y+(bottom+1-sy*edge)*dy;
      const radius = Math.max(w*.037,(last-first+1)*dx*.63);
      shadow(ctx,px+side*w*.045,py+depth*h*plane*.4+side*w*.045*tilt,radius+w*.1,h*plane,.23);
      shadow(ctx,px,py,radius,Math.max(2,h*.013),.34);
    }
    shadow(ctx,x+w*(.5+side*.045),y+h*(1-plane*2),w*.59,h*plane*2,.15);
    let first=-1, bottom=-1, prev=-1;
    for (let col=box.left; col<=box.right+1; col++) {
      let row = col>box.right ? -1 : box.bottom;
      while (row>=cutoff && row>=0 && mask[row*edge+col]<128) row--;
      if (first>=0 && (row<cutoff || Math.abs(prev-row)>Math.max(4,height*.045))) {
        contact(first,col-1,bottom);
        first = bottom = -1;
      }
      if (row>=cutoff && row>=0) {
        if (first<0) first=col;
        bottom = Math.max(bottom,row);
        // Break up a long base so the shadow follows a sloped floor.
        if (col-first >= Math.max(12,(box.right-box.left)*.32) && tilt) {
          contact(first,col,bottom);
          first = bottom = -1;
        }
      }
      prev = row;
    }
  }

  function drawGenerated(ctx, plate, source, frame, box) {
    const { width:w, height:h } = ctx.canvas;
    const {guide} = source;
    const pitch = Number.isFinite(guide?.pitch) ? clamp(guide.pitch,-65,90) : 22;
    const pw = plate.naturalWidth || plate.width, ph = plate.naturalHeight || plate.height;
    const ratio = Math.max(w / pw, h / ph);
    const hanging = guide?.support==='吊り下げ';
    const ground = !hanging && guide?.support!=='平置き' && guide?.support!=='壁掛け' && pitch<72;
    // Keep the projected floor visible when cropping a landscape view. Never
    // shear a generated room, or stretch a product to fill a square.
    const line = clamp(.66-pitch*.0122,.04,.76);
    const anchor = ground && guide ? Math.max(.5,line) : .5;
    ctx.drawImage(plate, (w-pw*ratio)/2, (h-ph*ratio)*anchor, pw*ratio, ph*ratio);
    if (hanging && box.top<=2) frame.y = 0;
    else if (!ground) frame.y = (h-frame.h)/2;
    else if (guide) frame.y = Math.min((h-frame.h)*.84,Math.max(frame.y,h*(line+.14)-frame.h));
    if (ground) drawGround(ctx,source.mask,box,frame,guide,pitch);
  }

  function render(target, source, { scene, plate, angle, size, mode, maxEdge }) {
    const { image, mask, estimate } = source;
    const scale = maxEdge / Math.max(image.width, image.height);
    const w = Math.max(1, Math.round(image.width*scale)), h = Math.max(1, Math.round(image.height*scale));
    if (target.width !== w) target.width = w;
    if (target.height !== h) target.height = h;
    const ctx = target.getContext('2d');
    if (mode === 'original') { ctx.drawImage(image,0,0,w,h); return; }
    const repair = mode === 'repair';
    const generated = scene === 'generated';
    const box = repair ? null : root.MercariBackgroundEngine.bounds(mask);
    let alpha;
    if (generated && !repair) {
      alpha = coverAlpha(source,box);
    } else {
      alpha = canvas(edge,edge);
      const ac = alpha.getContext('2d'), data = ac.createImageData(edge,edge);
      for (let i=0; i<mask.length; i++) {
        if (repair) {
          data.data[i*4] = 246; data.data[i*4+1] = 70; data.data[i*4+2] = 95;
          data.data[i*4+3] = (255-mask[i]) * .55;
        } else data.data[i*4+3] = (mask[i]-48) * 255 / 155;
      }
      ac.putImageData(data,0,0);
    }
    if (repair) {
      ctx.drawImage(image,0,0,w,h); ctx.drawImage(alpha,0,0,w,h);
      alpha.width = 0;
      return;
    }
    const frame = subjectFrame(box,w,h,size);
    if (generated) {
      drawGenerated(ctx, plate, source, frame, box);
    } else if (Object.prototype.hasOwnProperty.call(plates,scene)) {
      const camera = perspective(angle,estimate);
      drawPlate(ctx,plate,plates[scene],Math.min(camera.line,(frame.y+frame.h)/h-.11),camera.tilt);
    } else drawStudio(ctx,scene,estimate);
    if (!generated) drawContact(ctx,mask,box,frame);
    const fg = canvas(w,h), fc = fg.getContext('2d');
    const {sx,sy,sw,sh,x,y,w:dw,h:dh} = frame;
    fc.imageSmoothingQuality = 'high';
    fc.drawImage(image,sx*image.width,sy*image.height,sw*image.width,sh*image.height,x,y,dw,dh);
    fc.globalCompositeOperation = 'destination-in';
    fc.drawImage(alpha,sx*alpha.width,sy*alpha.height,sw*alpha.width,sh*alpha.height,x,y,dw,dh);
    ctx.drawImage(fg,0,0);
    // Release scratch space promptly on iOS.
    fg.width = alpha.width = 0;
  }
  const api = { prepare, prepareCover, coverAlpha, render, lighting, perspective, subjectFrame };
  root.MercariBackgroundScene = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis);
