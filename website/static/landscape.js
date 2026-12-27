// A pen-and-wash landscape, drawn once at twice the display resolution.
// The palette and seeded broken hatching follow the workbench's drawLandscape.
(() => {
  const canvas = document.querySelector('#landscape');
  if (!canvas) return;
  const c = canvas.getContext('2d', {willReadFrequently:true});
  if (!c) return;
  c.scale(2, 2);
  let seed = 231;
  const rand = () => (seed = 16807 * seed % 2147483647) / 2147483647;
  const sin = Math.sin;
  const ink = (color, a) => {
    c.fillStyle = c.strokeStyle = color;
    c.globalAlpha = Math.min(1, Math.max(0, a));
  };
  function line(x,y,u,v,w) {
    c.beginPath(); c.moveTo(x,y); c.lineTo(u,v); c.lineWidth=w; c.stroke();
  }
  function dot(x,y,r) {
    c.beginPath(); c.arc(x,y,r,0,Math.PI*2); c.fill();
  }
  function shape(points) {
    c.beginPath();
    points.forEach(([x,y]) => c.lineTo(x,y));
    c.fill();
  }
  function pine(x,y,h,a) {
    const lean = (rand() - .48) * .16;
    ink('#153d33',a);
    line(x,y,x+h*lean,y-h,h*.016);
    for(let i=0; i<26; i++){
      const t = rand()*.84;
      const side = i%2 ? 1 : -1;
      const w = h*(.028+t*.185)*(.4+rand()*.6);
      const u=x+lean*h*(1-t), v=y-h*(1-t);
      ink('#153d33',a*(.5+rand()*.45));
      line(u,v,u+w*side,v+w*.46,h*.009);
      for(let j=0;j<14;j++){
        const d = rand()*w, xx = u+side*d, yy = v+d*.45;
        line(xx,yy,xx+side*h*.026,yy-rand()*h*.06,h*.008);
        dot(xx,yy-rand()*h*.026,rand()*h*.023);
      }
    }
  }
  // A ridge fades into river mist along its foot. Short ink strokes follow
  // the local slope, with smaller trees on the far shore.
  function ridge(knots, color, a, depth, trees=0) {
    let rough=0, stain=0;
    for(let i=1; i<knots.length; i++){
      const [x0,y0] = knots[i-1], [x1,y1]=knots[i];
      for(let x=x0;x<x1;x+=.5){
        rough=rough*.96+(rand()-.5)*2.8;
        stain=stain*.984+(rand()-.5)*.15;
        const y=y0+(y1-y0)*(x-x0)/(x1-x0)+rough+2*sin(x*.32)+1.3*sin(x*.8);
        const strength=Math.min(1,(x-knots[0][0])/80)*a*(.8+stain*.55+.12*sin(x*.055));
        const slope=(y1-y0)/(x1-x0);
        for(let j=0;j<depth;j+=2){
          const t=j/depth;
          ink(color,strength*(1-t)**2*(.6+rand()*.45));
          c.fillRect(x,y+j,.8,2.4);
          if(rand()<.42){
            const lean=.43*sin(x*.056)+.22*slope;
            ink(color,strength*rand()*(1-t)**3);
            line(x,y+j,x+lean*(6+rand()*7),y+j+4+rand()*12,rand()*1.2+.22);
          }
        }
        if(trees && rand()<.21) pine(x,y+4,trees*(.15+rand()**2),a*.88*Math.min(1,(x-knots[0][0])/80));
      }
    }
  }
  ink('#bc5031',.91);dot(471,106,30);
  ink('#f8c5a1',.12);
  for(let i=0;i<360;i++){
    const t=rand()*6.28,r=rand()*29;
    dot(471+Math.cos(t)*r,106+sin(t)*r,rand()*1.1);
  }
  ridge([[0,314],[95,272],[210,193],[235,204],[323,125],[353,143],[377,130],[453,176],[535,153],[632,80],[684,114],[714,89],[854,178]],'#667f76',.29,173);
  ridge([[80,302],[239,224],[275,239],[348,200],[376,208],[450,171],[489,183],[575,121],[600,146],[635,117],[670,154],[745,104],[846,75]],'#507565',.45,153);
  ridge([[0,350],[130,295],[191,287],[286,234],[326,252],[372,221],[472,249],[572,177],[584,197],[636,170],[692,197],[826,115]],'#376354',.47,115,8);
  ridge([[110,345],[245,311],[322,291],[380,275],[432,286],[566,231],[612,251],[690,192],[736,171],[755,187],[828,121]],'#244e41',.66,92,15);
  for(let i=0;i<730;i++){
    const x=rand()*800,y=303+rand()*101;
    ink('#3d6759',rand()*.29*(1-Math.abs(350-y)/58));
    line(x,y,x+rand()*57,y,rand()*.9);
  }
  // A small skiff gives the lake a sense of scale.
  ink('#203e35',.9);
  shape([[300,346],[314,349],[342,349],[355,345],[346,352],[309,352]]);
  dot(326,334,1.9);
  shape([[321,347],[325,336],[328,337],[332,347]]);
  line(324,338,345,353,.9);
  line(321,333,331,333,1);
  for(let i=0;i<22;i++){
    ink('#365448',rand()*.25);
    const x=302+rand()*44,y=354+rand()*7;line(x,y,x+rand()*14,y,.7);
  }
  ridge([[405,369],[500,350],[578,320],[616,323],[682,286],[731,273],[813,221]],'#183e32',.93,79,31);
  for (const [x,y,h] of [[545,342,46],[576,329,73],[616,330,57],[638,316,114],[661,305,159],[703,300,118],[732,276,55],[768,254,104]]) pine(x,y,h,.94);
  ink('#293e36',.85);
  for (const [x,y,w] of [[186,153,7],[225,125,9],[245,137,5],[264,109,6],[281,102,4],[301,113,4]]) {
    c.beginPath();c.moveTo(x-w,y-w*.5);c.quadraticCurveTo(x-1,y-w*.42,x,y+1);
    c.quadraticCurveTo(x+w*.16,y-w*.52,x+w,y-w*.34);c.lineWidth=w*.15;c.stroke();
  }
})();
