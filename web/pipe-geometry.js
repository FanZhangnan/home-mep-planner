/* Analytic geometry shared by planning and independent verification. */
function createPipeGeometry(){
 'use strict';
 function sub(a,b){return a.map(function(x,i){return x-b[i];});}
 function add(a,b){return a.map(function(x,i){return x+b[i];});}
 function scale(a,k){return a.map(function(x){return x*k;});}
 function dot(a,b){return a.reduce(function(x,v,i){return x+v*b[i];},0);}
 function norm(a){return Math.sqrt(dot(a,a));}
 function unit(a){var n=norm(a);return n?scale(a,1/n):[0,0,0];}
 function cross(a,b){return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];}
 function dist(a,b){return norm(sub(a,b));}
 function isArc(s){return !!(s.geometry&&s.geometry.type==='arc');}
 function point(s,t){if(!isArc(s))return add(s.from,scale(sub(s.to,s.from),t));var g=s.geometry,n=unit(g.normal),v=sub(s.from,g.center),angle=g.sweepRad*t,c=Math.cos(angle),sn=Math.sin(angle);return add(g.center,add(add(scale(v,c),scale(cross(n,v),sn)),scale(n,dot(n,v)*(1-c))));}
 function tangent(s,end){if(!isArc(s))return unit(sub(s.to,s.from));var g=s.geometry,v=sub(end?s.to:s.from,g.center);return unit(scale(cross(unit(g.normal),v),g.sweepRad>=0?1:-1));}
 function length(s){return isArc(s)?Math.abs(s.geometry.sweepRad)*s.geometry.radiusMm:dist(s.from,s.to);}
 function valid(s){if(!isArc(s))return true;var g=s.geometry;if(!g.center||!g.normal||!(g.radiusMm>0)||!Number.isFinite(g.sweepRad)||Math.abs(g.sweepRad)>2*Math.PI+.0001||norm(g.normal)<.99)return false;return Math.abs(dist(g.center,s.from)-g.radiusMm)<.01&&Math.abs(dist(g.center,s.to)-g.radiusMm)<.01&&Math.abs(dot(sub(s.from,g.center),unit(g.normal)))<.01&&dist(point(s,1),s.to)<.01;}
 function samples(s,error){if(!isArc(s))return [s.from,s.to];var g=s.geometry,eps=error||.25,step=2*Math.acos(Math.max(-1,1-eps/g.radiusMm)),n=Math.max(2,Math.ceil(Math.abs(g.sweepRad)/(step||.01))),out=[];for(var i=0;i<=n;i++)out.push(i===0?s.from:i===n?s.to:point(s,i/n));return out;}
 function pieces(s,error){var pts=samples(s,error),out=[];for(var i=1;i<pts.length;i++)out.push({from:pts[i-1],to:pts[i],parent:s,id:s.id,index:i-1,curveErrorMm:isArc(s)?error||.25:0});return out;}
 function bbox(s,error){var p=samples(s,error),b={min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]};p.forEach(function(q){for(var k=0;k<3;k++){b.min[k]=Math.min(b.min[k],q[k]);b.max[k]=Math.max(b.max[k],q[k]);}});return b;}
 function boxDistance(a,b){var x=0;for(var k=0;k<3;k++){var d=Math.max(0,a.min[k]-b.max[k],b.min[k]-a.max[k]);x+=d*d;}return Math.sqrt(x);}
 function reverse(s){var copy=JSON.parse(JSON.stringify(s)),a=copy.from;copy.from=copy.to;copy.to=a;if(isArc(copy))copy.geometry.sweepRad=-copy.geometry.sweepRad;return copy;}
 function line(a,b,meta){return Object.assign({from:a.slice(),to:b.slice(),geometry:{type:'line'},length:dist(a,b)},meta||{});}
 function arc(a,b,c,n,r,angle,meta){return Object.assign({from:a.slice(),to:b.slice(),geometry:{type:'arc',center:c.slice(),normal:n.slice(),radiusMm:r,sweepRad:angle},length:r*Math.abs(angle)},meta||{});}
 // Fillet any rectilinear polyline. No radius shrinking; impossible corners are rejected.
 function fillet(pts,radius,meta){
  var p=[];pts.forEach(function(x){if(!p.length||dist(x,p[p.length-1])>.001)p.push(x.slice());});
  for(var i=1;i<p.length-1;){var u=unit(sub(p[i],p[i-1])),v=unit(sub(p[i+1],p[i]));if(dot(u,v)>.999999)p.splice(i,1);else i++;}
  var corners=[],trims=p.map(function(){return 0;});
  for(i=1;i<p.length-1;i++){var u=unit(sub(p[i],p[i-1])),v=unit(sub(p[i+1],p[i])),d=dot(u,v);if(d<-.99999)return {ok:false,reason:'路径含反向折返'};var angle=Math.acos(Math.max(-1,Math.min(1,d))),trim=radius*Math.tan(angle/2),a=add(p[i],scale(u,-trim)),b=add(p[i],scale(v,trim)),normal=unit(cross(u,v)),left=unit(cross(normal,u)),center=add(a,scale(left,radius));corners[i]={from:a,to:b,center:center,normal:normal,angle:angle,trim:trim};trims[i]=trim;}
  for(i=1;i<p.length;i++)if(trims[i-1]+trims[i]>dist(p[i-1],p[i])+.001)return {ok:false,reason:'直段不足以容纳设计半径',index:i,required:trims[i-1]+trims[i],available:dist(p[i-1],p[i])};
  var out=[],last=p[0];
  for(i=1;i<p.length-1;i++){var c=corners[i];if(dist(last,c.from)>.001)out.push(line(last,c.from,meta));out.push(arc(c.from,c.to,c.center,c.normal,radius,c.angle,meta));last=c.to;}
  if(p.length&&dist(last,p[p.length-1])>.001)out.push(line(last,p[p.length-1],meta));
  return {ok:true,segments:out,length:out.reduce(function(n,s){return n+s.length;},0)};
 }
 // Reject nonlocal tube self-contact, including a route revisiting its own cabinet tail.
 // Nearby stations on one smooth tube naturally touch; distant stations may not.
 function pathClear(segments,diameter){
  var stations=[],at=0,sampled=[],boxes=[];
  segments.forEach(function(s){stations.push(at);at+=length(s);sampled.push(piecesFor(s));boxes.push(bbox(s,.25));});
  function piecesFor(s){var ps=pieces(s,.25),L=length(s);return ps.map(function(p,i){return {from:p.from,to:p.to,offset:L*i/ps.length,span:L/ps.length,error:isArc(s)?.25:0};});}
  function nearest(a,b,c,d){
   var u=sub(b,a),v=sub(d,c),w=sub(a,c),A=dot(u,u),B=dot(u,v),C=dot(v,v),D=dot(u,w),E=dot(v,w),den=A*C-B*B;
   var t=den>1e-9?Math.max(0,Math.min(1,(B*E-C*D)/den)):0,q=C?Math.max(0,Math.min(1,(B*t+E)/C)):0;
   t=A?Math.max(0,Math.min(1,(B*q-D)/A)):0;q=C?Math.max(0,Math.min(1,(B*t+E)/C)):0;
   return {t:t,q:q,distance:dist(add(a,scale(u,t)),add(c,scale(v,q)))};
  }
  for(var i=0;i<segments.length;i++)for(var j=i+1;j<segments.length;j++){
   if(boxDistance(boxes[i],boxes[j])>diameter+.5)continue;
   for(var a of sampled[i])for(var b of sampled[j]){
    var hit=nearest(a.from,a.to,b.from,b.to);
    if(hit.distance>=diameter+a.error+b.error-.01)continue;
    var sa=stations[i]+a.offset+a.span*hit.t,sb=stations[j]+b.offset+b.span*hit.q;
    if(Math.abs(sb-sa)>2*diameter+.01)return false;
   }
  }
  return true;
 }
 return {pathClear:pathClear,sub:sub,add:add,scale:scale,dot:dot,norm:norm,unit:unit,cross:cross,distance:dist,isArc:isArc,point:point,tangent:tangent,length:length,valid:valid,samples:samples,pieces:pieces,bbox:bbox,boxDistance:boxDistance,reverse:reverse,line:line,arc:arc,fillet:fillet};
}
if(typeof module==='object'&&module.exports)module.exports={createPipeGeometry:createPipeGeometry};
