(function(){
      const root=document.getElementById("pw-fit-detail");
      if(!root)return;
      root.closest(".pw-fit").hidden=false;
      const svg=root.querySelector(".pw-drawing");
      const status=root.querySelector(".pw-update");
      const choices=Array.from(root.querySelectorAll("button"));
      const ns="http://www.w3.org/2000/svg";
      const duct=76.2, wall=5, corner=32, sleeve=1.8;
      const ink="var(--ink)", sheet="var(--sheet)", teal="var(--teal)", gold="var(--gold)", rule="var(--rule)";
      const mix=(color,percent)=>"color-mix(in srgb,"+color+" "+percent+"%,var(--sheet))";
      let gap=.30;
      function node(name,attrs={},parent=svg){
        const result=document.createElementNS(ns,name);
        for(const [k,v] of Object.entries(attrs))result.setAttribute(k,v);
        parent.appendChild(result);
        return result;
      }
      function path(d,stroke=rule,w=1,parent=svg,fill="none"){
        return node("path",{d,stroke,fill,"stroke-width":w,"stroke-linejoin":"round","stroke-linecap":"round"},parent);
      }
      function text(x,y,str,number=false){
        const label=node("text",{x,y,class:number?"pw-number":""});
        label.textContent=str;
      }
      function dim(x1,x2,y){
        path("M"+x1+" "+y+"H"+x2,ink);
        for(const [x,sign] of [[x1,1],[x2,-1]]){
          path("M"+x+" "+y+"l"+(6*sign)+" -2.6v5.2Z","none",0,svg,ink);
        }
      }
      function draw(){
        const width=Math.round(svg.getBoundingClientRect().width);
        if(width<=0)return;
        const f=parseFloat(getComputedStyle(svg).fontSize)||14;
        const stacked=width<Math.max(540,35*f);
        const panel=stacked?width:width/2;
        const side=Math.min(panel-46,stacked?192:242);
        const cx=panel/2, cy=side/2+2.6*f;
        const zoomMid=stacked?cx:panel*1.5;
        const planEnd=cy+side/2+3.1*f;
        const zoomTop=stacked?planEnd+2.25*f:2.6*f;
        const zoomHeight=stacked?Math.max(110,7.25*f):side;
        const end=zoomTop+zoomHeight+3.1*f;
        const opening=duct+2*gap;
        const scale=side/80.6;
        const zWidth=Math.min(panel-36,340);
        const zScale=zWidth/3.3;
        const dx=zoomMid-.2*zScale;
        const sx=dx+gap*zScale;
        const x0=zoomMid-zWidth/2,x1=zoomMid+zWidth/2;
        const bottom=zoomTop+zoomHeight;
        const cutY=zoomTop+zoomHeight*.59;
        const mag=dx+gap*zScale/2;
        svg.replaceChildren();
        svg.setAttribute("viewBox","0 0 "+width+" "+end);
        svg.style.height=end+"px";
        const defs=node("defs");
        const pattern=node("pattern",{id:"pw-fit-hatch",width:9,height:9,patternUnits:"userSpaceOnUse"},defs);
        path("M-1 1L1 -1M0 9L9 0M8 10L10 8",mix(teal,42),1,pattern);
        const grid=node("pattern",{id:"pw-fit-grid",width:16,height:16,patternUnits:"userSpaceOnUse"},defs);
        path("M16 0H0V16","var(--soft)",1,grid);
        node("rect",{width,height:end,fill:sheet});
        node("rect",{width,height:end,fill:"url(#pw-fit-grid)"});
        text(cx,1.4*f,"Top view");
        text(zoomMid,zoomTop-1.2*f,"Right edge, magnified");
        function ring(offset,paint){
          const r=(duct/2+offset)*scale;
          node("rect",{x:cx-r,y:cy-r,width:r*2,height:r*2,rx:(corner+offset)*scale,fill:paint});
        }
        ring(gap+sleeve,gold);
        ring(gap,sheet);
        ring(0,teal);
        ring(-wall,sheet);
        const edge=duct/2*scale;
        const tip=opening/2*scale;
        const y=cy+side/2+f;
        path("M"+(cx-tip)+" "+(cy+1.45*f)+"V"+(y+4)+"M"+(cx+tip)+" "+(cy+1.45*f)+"V"+(y+4));
        dim(cx-tip,cx+tip,y);
        text(cx,y+1.5*f,opening.toFixed(2)+" mm opening",true);
        text(cx,cy-.7*f,"Duct width");
        text(cx,cy+.72*f,duct.toFixed(2)+" mm",true);
        for(const sign of [-1,1]){
          const outside=cx+sign*edge;
          const reach=Math.max(1,Math.min(37,edge-3.4*f));
          path("M"+(outside-sign*reach)+" "+cy+"H"+outside,ink);
          path("M"+outside+" "+cy+"l"+(-6*sign)+" -2.6v5.2Z","none",0,svg,ink);
        }
        const mark=cx+edge+gap*scale/2;
        node("circle",{cx:mark,cy,r:12,fill:"none",stroke:ink,"stroke-width":1.4});
        if(!stacked){
          path("M"+(mark+12)+" "+cy+"L"+x0+" "+(zoomTop+zoomHeight*.34)+"M"+(mark+12)+" "+cy+"L"+x0+" "+(zoomTop+zoomHeight*.66),rule);
        }else{
          path("M"+(mark+12)+" "+cy+"H"+(width-7)+"V"+(zoomTop+12)+"H"+x1,rule);
        }
        node("rect",{x:x0,y:zoomTop,width:dx-x0,height:zoomHeight,fill:mix(teal,13)});
        node("rect",{x:x0,y:zoomTop,width:dx-x0,height:zoomHeight,fill:"url(#pw-fit-hatch)"});
        node("rect",{x:sx,y:zoomTop,width:x1-sx,height:zoomHeight,fill:mix(gold,22)});
        node("rect",{x:dx,y:zoomTop,width:sx-dx,height:zoomHeight,fill:sheet});
        path("M"+dx+" "+zoomTop+"V"+bottom,teal,2);
        path("M"+sx+" "+zoomTop+"V"+bottom,gold,2);
        const labelY=zoomTop+zoomHeight*.31;
        for(const [x,str,swatch] of [[(x0+dx)/2,"Duct",teal],[(x1+sx)/2,"Cover",gold]]){
          node("rect",{x:x-1.85*f,y:labelY-1.05*f,width:3.7*f,height:1.55*f,fill:sheet});
          path("M"+(x-1.85*f)+" "+(labelY+.5*f)+"h"+(3.7*f),swatch,2);
          text(x,labelY,str);
        }
        dim(dx,sx,cutY);
        path("M"+mag+" "+(cutY+6)+"V"+(bottom+f),ink);
        text(zoomMid,bottom+2.5*f,gap.toFixed(2)+" mm gap per side",true);
      }
      function choose(button){
        gap=Number(button.dataset.gap);
        choices.forEach(item=>item.setAttribute("aria-pressed",String(item===button)));
        status.textContent=button.textContent+" · "+(2*gap).toFixed(2)+" mm total clearance · Fit untested";
        svg.setAttribute("aria-label","Top view of a "+duct.toFixed(2)+" mm duct in a "+(duct+2*gap).toFixed(2)+" mm opening. The magnified right edge shows "+gap.toFixed(2)+" mm of space per side.");
        draw();
      }
      choices.forEach(button=>button.addEventListener("click",()=>choose(button)));
      choose(choices[0]);
      let lastWidth=0;
      new ResizeObserver(entries=>{
        const next=entries[0].contentRect.width;
        if(next!==lastWidth){lastWidth=next;draw();}
      }).observe(root);
    })();
document.querySelector(".pw-invitation").hidden=false;
