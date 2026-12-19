'use strict';

// The edit is already photographed in the original camera frame. Never fit
// the item to a new position, draw a second shadow or crop either layer here.
globalThis.MercariPhotoMatch = (() => {
  const refuse = () => {throw Error('商品が元写真と一致しません。元写真を使用します。');};

  function geometry(image,plate,maxEdge) {
    const w=image?.naturalWidth || image?.width, h=image?.naturalHeight || image?.height;
    const x=plate?.naturalWidth || plate?.width, y=plate?.naturalHeight || plate?.height;
    if(![w,h,x,y,maxEdge].every(n=>Number.isFinite(n)&&n>0) ||
       Math.abs((x*h)/(y*w)-1)>.02) refuse();
    const scale=Math.min(1,maxEdge/Math.max(w,h));
    return [Math.round(w*scale),Math.round(h*scale)];
  }

  function compare(original,edit,alpha) {
    let area=0,changed=0;
    for(let i=0;i<alpha.length;i+=4) {
      if(edit[i+3]<245)refuse();
      if(alpha[i+3]<192)continue;
      area++;
      if(Math.abs(original[i]-edit[i])+Math.abs(original[i+1]-edit[i+1])+
         Math.abs(original[i+2]-edit[i+2])>135)changed++;
    }
    const fraction=area*4/alpha.length;
    if(!area || fraction>.995 || changed/area>.56)refuse();
    return fraction<.05 || fraction>.94 || changed/area>.15;
  }

  function render(target,source,{plate,guide,maxEdge}) {
    if(guide?.direct!==true || !['matched','review'].includes(guide.match))refuse();
    const [width,height]=geometry(source.image,plate,maxEdge);
    const alpha=globalThis.MercariBackgroundScene.coverAlpha(source);
    const top=document.createElement('canvas');
    try {
      const scale=Math.min(1,224/Math.max(width,height));
      top.width=Math.round(width*scale);
      top.height=Math.round(height*scale);
      const ctx=top.getContext('2d',{willReadFrequently:true});
      function sample(image) {
        ctx.clearRect(0,0,top.width,top.height);
        ctx.drawImage(image,0,0,top.width,top.height);
        return ctx.getImageData(0,0,top.width,top.height).data;
      }
      const check=compare(sample(source.image),sample(plate),sample(alpha));
      top.width=target.width=width;
      top.height=target.height=height;
      ctx.drawImage(source.image,0,0,width,height);
      ctx.globalCompositeOperation='destination-in';
      ctx.drawImage(alpha,0,0,width,height);
      const dst=target.getContext('2d');
      dst.drawImage(plate,0,0,width,height);
      dst.drawImage(top,0,0);
      return {uncertain: check || guide.match!=='matched' || !!source.uncertain};
    } finally {
      alpha.width=top.width=0;
    }
  }
  return {render,...(globalThis.__MERCARI_TEST__?{geometry,compare}:{})};
})();
